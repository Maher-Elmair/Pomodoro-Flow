import { beforeEach, describe, expect, it } from 'vitest'

import { expectConsole } from '../setup/console-guard'
import { computeSyncStatusAfterFlush } from '../../src/app/lib/cloud/syncStatus.rules'
import {
  RETRY_BACKOFF_BASE_MS,
  RETRY_BACKOFF_MAX_MS,
  SLOW_RETRY_BACKOFF_BASE_MS,
  SLOW_RETRY_BACKOFF_MAX_MS,
  clearRetryBackoff,
  deadLetterSize,
  deferOp,
  enqueue,
  isDeferredError,
  isForeignKeyError,
  isPermanentError,
  isSchemaError,
  markOpError,
  queueSize,
  readDeadLetter,
  readQueue,
  retryDelayMs,
  writeQueue,
} from '../../src/app/lib/cloud/syncQueue'
import type { SyncEntity, SyncOp, SyncOpType } from '../../src/app/lib/cloud/syncQueue'

class MemoryStorage {
  private data = new Map<string, string>()

  getItem(key: string): string | null {
    return this.data.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.data.set(key, String(value))
  }

  removeItem(key: string): void {
    this.data.delete(key)
  }
}

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const TASK = '11111111-1111-4111-8111-111111111111'
const SESSION_A = '22222222-2222-4222-8222-222222222222'
const SESSION_B = '33333333-3333-4333-8333-333333333333'
const T = '2026-06-10T10:00:00.000Z'

function op(
  entity: SyncEntity,
  type: SyncOpType,
  entityId: string,
  payload: Record<string, unknown> = {},
) {
  return { entity, type, entityId, payload, clientUpdatedAt: T }
}

function stored(id: string, overrides: Partial<SyncOp> = {}): SyncOp {
  return {
    id,
    entity: 'task',
    type: 'create',
    entityId: TASK,
    payload: { id: TASK },
    clientUpdatedAt: T,
    retries: 0,
    ...overrides,
  }
}

beforeEach(() => {
  ;(globalThis as unknown as { window: unknown }).window = {
    localStorage: new MemoryStorage(),
  }
})

describe('syncQueue.enqueue — coalescing', () => {
  it('collapses two identical creates into one op', () => {
    enqueue(USER, op('task', 'create', TASK, { id: TASK, title: 'A' }))
    enqueue(USER, op('task', 'create', TASK, { id: TASK, title: 'A' }))

    expect(queueSize(USER)).toBe(1)
    expect(readQueue(USER)[0].type).toBe('create')
  })

  it('create followed by update stays a create with the merged payload', () => {
    enqueue(USER, op('task', 'create', TASK, { id: TASK, title: 'A', notes: null }))
    enqueue(USER, op('task', 'update', TASK, { title: 'B' }))

    const queue = readQueue(USER)
    expect(queue).toHaveLength(1)
    expect(queue[0].type).toBe('create')
    expect(queue[0].payload).toEqual({ id: TASK, title: 'B', notes: null })
  })

  it('re-enqueuing a failed op keeps retries/lastError but re-arms it', () => {
    writeQueue(USER, [
      stored('op1', {
        retries: 3,
        lastError: 'boom',
        nextRetryAt: Date.now() + 60000,
        payload: { id: TASK, title: 'A' },
      }),
    ])

    enqueue(USER, op('task', 'update', TASK, { title: 'B' }))

    const queue = readQueue(USER)
    expect(queue).toHaveLength(1)
    expect(queue[0]).toMatchObject({ id: 'op1', type: 'create', retries: 3, lastError: 'boom' })
    expect(queue[0].nextRetryAt).toBeUndefined()
    expect(queue[0].payload).toEqual({ id: TASK, title: 'B' })
  })

  it('collapses duplicate pending ops already in storage into one', () => {
    writeQueue(USER, [
      stored('a', { payload: { id: TASK, title: 'A' } }),
      stored('b', { payload: { id: TASK, notes: 'n' } }),
      stored('c', { entity: 'session', entityId: SESSION_A, payload: { id: SESSION_A } }),
    ])

    enqueue(USER, op('task', 'update', TASK, { archived_at: null }))

    const queue = readQueue(USER)
    expect(queue.filter((o) => o.entity === 'task')).toHaveLength(1)
    expect(queue.filter((o) => o.entity === 'session')).toHaveLength(1)
    expect(queue.find((o) => o.entity === 'task')?.payload).toEqual({
      id: TASK,
      title: 'A',
      notes: 'n',
      archived_at: null,
    })
  })
})

describe('syncQueue.enqueue — deletes', () => {
  it('drops a create that never reached the server', () => {
    enqueue(USER, op('task', 'create', TASK, { id: TASK }))
    enqueue(USER, op('task', 'delete', TASK))

    expect(queueSize(USER)).toBe(0)
  })

  it('replaces a pending update with a single delete', () => {
    enqueue(USER, op('task', 'update', TASK, { id: TASK, title: 'A' }))
    enqueue(USER, op('task', 'delete', TASK))

    const queue = readQueue(USER)
    expect(queue).toHaveLength(1)
    expect(queue[0].type).toBe('delete')
  })

  it('nulls task_id on queued sessions pointing at a deleted task (ON DELETE SET NULL)', () => {
    enqueue(USER, op('task', 'create', TASK, { id: TASK }))
    enqueue(USER, op('session', 'create', SESSION_A, { id: SESSION_A, task_id: TASK }))
    enqueue(
      USER,
      op('session', 'create', SESSION_B, {
        id: SESSION_B,
        task_id: '44444444-4444-4444-8444-444444444444',
      }),
    )

    enqueue(USER, op('task', 'delete', TASK))

    const queue = readQueue(USER)
    expect(queue).toHaveLength(2)
    expect(queue.find((o) => o.entityId === SESSION_A)?.payload).toMatchObject({ task_id: null })
    expect(queue.find((o) => o.entityId === SESSION_B)?.payload).toMatchObject({
      task_id: '44444444-4444-4444-8444-444444444444',
    })
    expect(queue.every((o) => o.type !== 'delete')).toBe(true)
  })
})

describe('backoff and error classification', () => {
  it('uses 5s→5min exponential backoff for ordinary errors', () => {
    expect(retryDelayMs(1)).toBe(RETRY_BACKOFF_BASE_MS)
    expect(retryDelayMs(2)).toBe(RETRY_BACKOFF_BASE_MS * 2)
    expect(retryDelayMs(3)).toBe(RETRY_BACKOFF_BASE_MS * 4)
    expect(retryDelayMs(10)).toBe(RETRY_BACKOFF_MAX_MS)
  })

  it('uses 1min→30min for schema/FK errors', () => {
    expect(retryDelayMs(1, true)).toBe(SLOW_RETRY_BACKOFF_BASE_MS)
    expect(retryDelayMs(3, true)).toBe(SLOW_RETRY_BACKOFF_BASE_MS * 4)
    expect(retryDelayMs(10, true)).toBe(SLOW_RETRY_BACKOFF_MAX_MS)
  })

  it('classifies schema errors (table-wide) separately from FK errors (row-level)', () => {
    expect(isSchemaError('missing column [PGRST204]')).toBe(true)
    expect(isSchemaError('missing column [42703]')).toBe(true)
    expect(isSchemaError('undefined table [42P04]')).toBe(true)
    expect(isSchemaError('fv [23503]')).toBe(false)

    expect(isDeferredError('fv [23503]')).toBe(true)
    expect(isDeferredError('missing column [PGRST204]')).toBe(true)
    expect(isDeferredError('network down')).toBe(false)

    expect(isForeignKeyError('violates foreign key [23503]')).toBe(true)
    expect(isForeignKeyError('missing column [PGRST204]')).toBe(false)
  })

  it('classifies permanent errors such as invalid uuid (22P02)', () => {
    expect(isPermanentError('invalid input syntax for type uuid [22P02]')).toBe(true)
    expect(isPermanentError('network down')).toBe(false)
  })

  it('moves an op to dead letter after three permanent failures', () => {
    writeQueue(USER, [stored('op1', { entity: 'notification', entityId: 'notif-1' })])
    const err = 'invalid input syntax for type uuid [22P02]'
    markOpError(USER, 'op1', err)
    markOpError(USER, 'op1', err)
    markOpError(USER, 'op1', err)

    expect(queueSize(USER)).toBe(0)
    expect(deadLetterSize(USER)).toBe(1)
    expect(readDeadLetter(USER)[0].lastError).toBe(err)
    // The move is reported exactly once, and only on the third failure.
    expect(
      expectConsole('warn', 'moved op to dead letter after 3 permanent failures (notif-1)'),
    ).toBe(1)
  })

  it('refuses to enqueue entity ids that are not uuids', () => {
    enqueue(USER, op('notification', 'create', 'notif-1', {}))
    expect(queueSize(USER)).toBe(0)
    expectConsole('warn', 'refused enqueue: notification entityId is not a uuid (notif-1)')
  })

  it('markOpError records the failure and schedules a retry', () => {
    writeQueue(USER, [stored('op1')])
    const before = Date.now()
    markOpError(USER, 'op1', 'network down')

    const after = readQueue(USER)[0]
    expect(after.retries).toBe(1)
    expect(after.lastError).toBe('network down')
    expect(after.nextRetryAt).toBeGreaterThanOrEqual(before + 4900)
    expect(after.nextRetryAt).toBeLessThanOrEqual(Date.now() + 5200)
  })

  it('markOpError parks FK failures on the slow curve', () => {
    writeQueue(USER, [stored('op1')])
    const before = Date.now()
    markOpError(USER, 'op1', 'violates foreign key [23503]')

    const after = readQueue(USER)[0]
    expect(after.nextRetryAt).toBeGreaterThanOrEqual(before + 59000)
    expect(after.nextRetryAt).toBeLessThanOrEqual(Date.now() + 61000)
  })

  it('clearRetryBackoff drops timers but keeps failure history', () => {
    writeQueue(USER, [
      stored('a', { retries: 2, lastError: 'x', nextRetryAt: Date.now() + 60000 }),
      stored('b', { retries: 0 }),
    ])

    clearRetryBackoff(USER)

    const [a, b] = readQueue(USER)
    expect(a.nextRetryAt).toBeUndefined()
    expect(a.retries).toBe(2)
    expect(a.lastError).toBe('x')
    expect(b.nextRetryAt).toBeUndefined()
  })

  it('deferOp postpones without counting a failure', () => {
    writeQueue(USER, [stored('a', { retries: 4, lastError: 'kept' })])
    const before = Date.now()

    deferOp(USER, 'a', 30000)

    const after = readQueue(USER)[0]
    expect(after.retries).toBe(4)
    expect(after.lastError).toBe('kept')
    expect(after.nextRetryAt).toBeGreaterThanOrEqual(before + 29000)
    expect(after.nextRetryAt).toBeLessThanOrEqual(Date.now() + 31000)
  })
})

describe('sync status with deferred dependencies', () => {
  it('does not report synced when a task create failed and a session is deferred (P-34)', () => {
    writeQueue(USER, [
      stored('task-1', {
        id: 'task-1',
        entity: 'task',
        type: 'create',
        entityId: TASK,
        retries: 1,
        lastError: 'network down',
        nextRetryAt: Date.now() + 60_000,
      }),
      stored('session-1', {
        id: 'session-1',
        entity: 'session',
        type: 'create',
        entityId: SESSION_A,
        payload: { id: SESSION_A, task_id: TASK },
        nextRetryAt: Date.now() + 30_000,
      }),
    ])
    expect(queueSize(USER)).toBe(2)

    // The task create failed in this pass and the session was deferred waiting
    // for it, so the pass must expose a non-synced state.
    const status = computeSyncStatusAfterFlush(true, true, true)
    expect(status).not.toBe('synced')
    expect(status).toBe('error')

    // A deferral with no hard failure is "pending", still never "synced".
    expect(computeSyncStatusAfterFlush(false, true, true)).toBe('pending')
    expect(computeSyncStatusAfterFlush(false, false, true, 3)).toBe('pending')
    expect(computeSyncStatusAfterFlush(false, false, true)).toBe('synced')
    expect(computeSyncStatusAfterFlush(false, false, false)).toBe('offline')
  })
})

describe('syncQueue limits', () => {
  it('caps the persisted queue at 2000 ops, keeping the newest', () => {
    const many = Array.from({ length: 2005 }, (_, i) =>
      stored('op-' + i, { entityId: 'task-' + i }),
    )
    writeQueue(USER, many)

    const queue = readQueue(USER)
    expect(queue).toHaveLength(2000)
    expect(queue[queue.length - 1].entityId).toBe('task-2004')
  })
})

describe('quote entities', () => {
  beforeEach(() => {
    ;(globalThis as { window?: unknown }).window = { localStorage: new MemoryStorage() }
  })

  it('treats a missing table (migration not run yet) as a schema error', () => {
    expect(isSchemaError("Could not find the table 'public.custom_quotes' [PGRST205]")).toBe(true)
    expect(isSchemaError('relation "custom_quotes" does not exist [42P01]')).toBe(true)
    expect(isDeferredError('relation "custom_quotes" does not exist [42P01]')).toBe(true)
  })

  it('the 20-quote database limit (23514) is a permanent error, not retried forever', () => {
    expect(isPermanentError('custom quote limit reached (20 per user) [23514]')).toBe(true)
  })

  it('quote ids must be uuids, flag and settings ids are free-form', () => {
    enqueue(USER, op('quote', 'create', 'q-not-a-uuid'))
    expect(queueSize(USER)).toBe(0)
    expectConsole('warn', 'refused enqueue: quote entityId is not a uuid (q-not-a-uuid)')
    enqueue(USER, op('quote', 'create', TASK))
    enqueue(USER, op('quoteFlag', 'update', 'q001'))
    enqueue(USER, op('quoteSettings', 'update', 'self'))
    expect(queueSize(USER)).toBe(3)
  })

  it('coalesces repeated flag changes for the same quote into one op', () => {
    enqueue(USER, {
      ...op('quoteFlag', 'update', 'q001', { isFavorite: true }),
      clientUpdatedAt: T,
    })
    enqueue(USER, {
      ...op('quoteFlag', 'update', 'q001', { isFavorite: false }),
      clientUpdatedAt: T,
    })
    const ops = readQueue(USER)
    expect(ops).toHaveLength(1)
    expect(ops[0].payload).toEqual({ isFavorite: false })
  })

  it('a delete replaces the pending flag change (the server delete is idempotent)', () => {
    enqueue(USER, op('quoteFlag', 'update', 'q001', { isFavorite: true }))
    enqueue(USER, op('quoteFlag', 'delete', 'q001'))
    expect(readQueue(USER).map((o) => o.type)).toEqual(['delete'])
  })

  it('a delete cancels a create that never reached the server', () => {
    enqueue(USER, op('quote', 'create', TASK))
    enqueue(USER, op('quote', 'delete', TASK))
    expect(queueSize(USER)).toBe(0)
  })
})
