import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { mergePulledTasks, type SyncTask } from '../../src/app/lib/cloud/taskMerge.rules'
import {
  addSyncedTaskId,
  readSyncedTaskIds,
  syncedTaskIdsKey,
  writeSyncedTaskIds,
} from '../../src/app/lib/cloud/syncedTaskIds'

function task(id: string, overrides: Partial<SyncTask> = {}): SyncTask {
  return {
    id,
    title: `Task ${id}`,
    priority: 'medium',
    status: 'pending',
    estimatedPomodoros: 1,
    completedPomodoros: 0,
    createdAt: '2026-06-10T09:00:00.000Z',
    updatedAt: '2026-06-10T09:00:00.000Z',
    ...overrides,
  }
}

const ids = (...values: string[]) => new Set(values)
const T1 = '11111111-1111-4111-8111-111111111111'
const T2 = '22222222-2222-4222-8222-222222222222'
const T3 = '33333333-3333-4333-8333-333333333333'

describe('mergePulledTasks — local-only classification', () => {
  it('keeps a task that was created locally and queues exactly one create', () => {
    const local = task(T1)
    const plan = mergePulledTasks([], [local], ids())

    expect(plan.tasks.map((t) => t.id)).toEqual([T1])
    expect(plan.remoteDeletedIds).toEqual([])
    expect(plan.toCreate).toHaveLength(1)
    expect(plan.toCreate[0]).toMatchObject({ position: 0, task: { id: T1 } })
  })

  it('drops a previously synced task that the server no longer has', () => {
    // Device B was offline when device A deleted T1.
    const local = task(T1)
    const plan = mergePulledTasks([], [local], ids(T1))

    expect(plan.tasks).toEqual([])
    expect(plan.remoteDeletedIds).toEqual([T1])
    // The crucial guard: a remote deletion must never be re-created.
    expect(plan.toCreate).toEqual([])
  })

  it('classifies a mixed pull correctly', () => {
    const persisted = task(T1, { title: 'known' })
    const offlineNew = task(T2)
    const remoteOnly = task(T3)
    // T1 was synced and is now gone remotely; T2 is new locally; T3 is server-only.
    const plan = mergePulledTasks([remoteOnly], [persisted, offlineNew], ids(T1))

    expect(plan.tasks.map((t) => t.id).sort()).toEqual([T2, T3].sort())
    expect(plan.remoteDeletedIds).toEqual([T1])
    expect(plan.toCreate.map((c) => c.task.id)).toEqual([T2])
  })
})

describe('mergePulledTasks — existing and modified tasks', () => {
  it('keeps the local edit when it is newer than the server row', () => {
    const local = task(T1, {
      title: 'edited on this device',
      updatedAt: '2026-06-10T10:00:00.000Z',
    })
    const server = task(T1, {
      title: 'old server',
      updatedAt: '2026-06-10T09:30:00.000Z',
    })

    const plan = mergePulledTasks([server], [local], ids(T1))

    expect(plan.tasks).toHaveLength(1)
    expect(plan.tasks[0].title).toBe('edited on this device')
    expect(plan.toCreate).toEqual([])
    expect(plan.remoteDeletedIds).toEqual([])
  })

  it('takes the server edit when it is newer (or tied)', () => {
    const local = task(T1, {
      title: 'old local',
      updatedAt: '2026-06-10T09:30:00.000Z',
    })
    const server = task(T1, {
      title: 'edited elsewhere',
      updatedAt: '2026-06-10T10:00:00.000Z',
    })

    const plan = mergePulledTasks([server], [local], ids(T1))

    expect(plan.tasks).toHaveLength(1)
    expect(plan.tasks[0].title).toBe('edited elsewhere')
    expect(plan.toCreate).toEqual([])
  })

  it('adds server-only rows without marking them for creation', () => {
    const plan = mergePulledTasks([task(T1)], [], ids())

    expect(plan.tasks.map((t) => t.id)).toEqual([T1])
    expect(plan.toCreate).toEqual([])
    expect(plan.remoteDeletedIds).toEqual([])
  })

  it('never drops two different ids just because one was deleted remotely', () => {
    const plan = mergePulledTasks([task(T2)], [task(T1), task(T2)], ids(T1, T2))

    expect(plan.tasks.map((t) => t.id)).toEqual([T2])
    expect(plan.remoteDeletedIds).toEqual([T1])
  })
})

function fakeStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key)
    },
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
  }
}

describe('syncedTaskIds storage', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { localStorage: fakeStorage() })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps a separate set per account (P-02 transitions cannot leak ids)', () => {
    addSyncedTaskId('user-a', T1)
    addSyncedTaskId('user-b', T2)

    expect([...readSyncedTaskIds('user-a')]).toEqual([T1])
    expect([...readSyncedTaskIds('user-b')]).toEqual([T2])
    expect(syncedTaskIdsKey('user-a')).not.toBe(syncedTaskIdsKey('user-b'))
  })

  it('does not duplicate an id and can be replaced/pruned', () => {
    addSyncedTaskId('user-a', T1)
    addSyncedTaskId('user-a', T1)
    expect([...readSyncedTaskIds('user-a')]).toEqual([T1])

    writeSyncedTaskIds('user-a', [T1, T2])
    expect([...readSyncedTaskIds('user-a')]).toEqual([T1, T2])

    writeSyncedTaskIds('user-a', [])
    expect([...readSyncedTaskIds('user-a')]).toEqual([])
  })

  it('degrades to an empty set when storage is unavailable', () => {
    vi.unstubAllGlobals()
    expect([...readSyncedTaskIds('user-a')]).toEqual([])
    expect(() => addSyncedTaskId('user-a', T1)).not.toThrow()
  })
})

describe('mergePulledTasks — edits made while no account was signed in', () => {
  const OLD = '2026-06-10T09:00:00.000Z'
  const NEW = '2026-06-11T09:00:00.000Z'
  const none = { deletedIds: new Set<string>(), changedIds: new Set<string>() }

  it('keeps the newer local row and hands it back to be pushed as an update', () => {
    const server = task(T1, { title: 'old', updatedAt: OLD })
    const local = task(T1, { title: 'edited offline', status: 'active', updatedAt: NEW })
    const plan = mergePulledTasks([server], [local], ids(T1), none)

    expect(plan.tasks[0]).toMatchObject({ title: 'edited offline', status: 'active' })
    expect(plan.toUpdate).toHaveLength(1)
    expect(plan.toUpdate[0]).toMatchObject({
      position: 0,
      task: { id: T1, title: 'edited offline' },
    })
    expect(plan.toCreate).toEqual([])
  })

  it('does not push again when a queued op already carries the change', () => {
    const server = task(T1, { updatedAt: OLD })
    const local = task(T1, { title: 'edited', updatedAt: NEW })
    const plan = mergePulledTasks([server], [local], ids(T1), {
      deletedIds: new Set(),
      changedIds: new Set([T1]),
    })
    expect(plan.tasks[0].title).toBe('edited')
    expect(plan.toUpdate).toEqual([])
  })

  it('a newer server row wins and nothing is pushed', () => {
    const server = task(T1, { title: 'from other device', updatedAt: NEW })
    const local = task(T1, { title: 'stale', updatedAt: OLD })
    const plan = mergePulledTasks([server], [local], ids(T1), none)
    expect(plan.tasks[0].title).toBe('from other device')
    expect(plan.toUpdate).toEqual([])
  })

  it('equal timestamps push nothing (this is what stops a push loop after the push lands)', () => {
    const plan = mergePulledTasks([task(T1)], [task(T1)], ids(T1), none)
    expect(plan.toUpdate).toEqual([])
  })

  it('a task deleted while signed out does not come back from the server', () => {
    const plan = mergePulledTasks([task(T1), task(T2)], [task(T2)], ids(T1, T2), {
      deletedIds: new Set([T1]),
      changedIds: new Set(),
    })
    expect(plan.tasks.map((t) => t.id)).toEqual([T2])
    expect(plan.remoteDeletedIds).toEqual([])
  })
})

describe('mergePulledTasks — rows rejected by validation', () => {
  const none = { deletedIds: new Set<string>(), changedIds: new Set<string>() }

  it('keeps a previously synced local task whose server row failed validation', () => {
    const local = task(T1)
    const plan = mergePulledTasks([], [local], ids(T1), {
      ...none,
      rejectedIds: new Set([T1]),
    })
    expect(plan.remoteDeletedIds).toEqual([])
    expect(plan.tasks.map((t) => t.id)).toEqual([T1])
  })

  it('does not re-create a rejected row, which would overwrite the server copy', () => {
    const plan = mergePulledTasks([], [task(T1)], ids(), { ...none, rejectedIds: new Set([T1]) })
    expect(plan.toCreate).toEqual([])
  })

  it('still treats a missing, valid, previously synced row as a remote deletion', () => {
    const plan = mergePulledTasks([], [task(T1)], ids(T1), { ...none, rejectedIds: new Set([T2]) })
    expect(plan.remoteDeletedIds).toEqual([T1])
  })
})
