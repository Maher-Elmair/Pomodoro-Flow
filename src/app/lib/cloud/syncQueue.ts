// ─────────────────────────────────────────────────────────────────────────────
// Local Sync Queue
//
// Persists pending mutations to localStorage so they survive reloads and can
// be flushed once the network/auth is available. One queue per signed-in
// user; guest sessions share the "guest" bucket but are never flushed.
// ─────────────────────────────────────────────────────────────────────────────

export type SyncOpType = 'create' | 'update' | 'delete'
export type SyncEntity =
  | 'task'
  | 'session'
  | 'cycle'
  | 'notification'
  | 'setting'
  | 'profile'
  | 'quote' // a custom quote the user wrote
  | 'quoteFlag' // favorite / hidden flags of one quote (entityId = quote id)
  | 'quoteSettings' // the user's single quote-settings row (entityId = 'self')

export interface SyncOp<P = unknown> {
  id: string // op id (uuid-ish, only meaningful locally)
  entity: SyncEntity
  type: SyncOpType
  entityId: string // row id in the target table
  payload: P // partial row for create/update; ignored for delete
  clientUpdatedAt: string // ISO — used for LWW
  retries: number
  lastError?: string
  /** Epoch ms before which this op must not be retried (exponential backoff). */
  nextRetryAt?: number
}

// Exponential backoff for failed ops: 5s, 10s, 20s … capped at 5 minutes.
// A persistent failure (e.g. a missing column on the server) keeps the op in
// the queue without hammering the API, and the op still syncs on its own once
// the cause is fixed.
export const RETRY_BACKOFF_BASE_MS = 5_000
export const RETRY_BACKOFF_MAX_MS = 5 * 60_000

// Errors that can't clear until something OUTSIDE the request changes — the
// server schema (missing column/table) or a referenced row syncing first
// (23503 FK violation). Retrying them every few seconds is pure noise, so
// they back off on a much slower curve: 1, 2, 4 … minutes, capped at 30.
// clearRetryBackoff() (called on every app start) drops the timer so the next
// reload after the fix retries immediately.
export const SLOW_RETRY_BACKOFF_BASE_MS = 60_000
export const SLOW_RETRY_BACKOFF_MAX_MS = 30 * 60_000

// PGRST204 missing column · 42703 undefined column · 42P04 duplicate database
// PGRST205 table not in the schema cache · 42P01 undefined table (migration not run yet)
const SCHEMA_ERROR_CODES = new Set(['PGRST204', '42703', '42P04', 'PGRST205', '42P01'])

/** Postgres / PostgREST errors that will never succeed on retry with the same payload. */
const PERMANENT_ERROR_CODES = new Set([
  '22P02', // invalid_text_representation (e.g. notif-* in a uuid column)
  '22003',
  '22007',
  '22001',
  '23502',
  '23514',
  '42501',
])

export const PERMANENT_ERROR_MAX_RETRIES = 3
const DEAD_LETTER_PREFIX = 'focusflow:deadLetter:'
const MAX_DEAD_LETTER_OPS = 100

const UUID_ENTITIES = new Set<SyncEntity>(['task', 'notification', 'session', 'cycle', 'quote'])

/** describeError() appends " [CODE]" — extract it, if any. */
function errorCode(error: string): string | null {
  const match = /\s\[([A-Z0-9]+)\]$/.exec(error)
  return match === null ? null : match[1]
}

/** Schema/cache errors: the whole TABLE is unusable until the DB changes. */
export function isSchemaError(error: string): boolean {
  const code = errorCode(error)
  return code !== null && SCHEMA_ERROR_CODES.has(code)
}

/** Schema errors + FK violations: unusable right now, but not permanently. */
export function isDeferredError(error: string): boolean {
  const code = errorCode(error)
  return code !== null && (SCHEMA_ERROR_CODES.has(code) || code === '23503')
}

export function isForeignKeyError(error: string): boolean {
  return errorCode(error) === '23503'
}

export function isPermanentError(error: string): boolean {
  const code = errorCode(error)
  return code !== null && PERMANENT_ERROR_CODES.has(code)
}

function deadLetterKey(userId: string): string {
  return `${DEAD_LETTER_PREFIX}${userId}`
}

/** localStorage.getItem throws when storage access is blocked, so reads go through here. */
function readStorage(storageKey: string): string | null {
  try {
    return window.localStorage.getItem(storageKey)
  } catch {
    return null
  }
}

export function readDeadLetter(userId: string): SyncOp[] {
  if (typeof window === 'undefined') return []
  return safeParse(readStorage(deadLetterKey(userId)))
}

function appendDeadLetter(userId: string, op: SyncOp, error: string): void {
  if (typeof window === 'undefined') return
  const entry: SyncOp = { ...op, lastError: error }
  const list = readDeadLetter(userId)
  list.push(entry)
  const capped =
    list.length > MAX_DEAD_LETTER_OPS ? list.slice(list.length - MAX_DEAD_LETTER_OPS) : list
  try {
    window.localStorage.setItem(deadLetterKey(userId), JSON.stringify(capped))
  } catch (e) {
    // Same reasoning as writeQueue: losing a dead-letter record is better than throwing.
    console.warn('[sync] could not persist the dead-letter list:', e)
  }
}

export function deadLetterSize(userId: string): number {
  return readDeadLetter(userId).length
}

export function retryDelayMs(retries: number, slow = false): number {
  const base = slow ? SLOW_RETRY_BACKOFF_BASE_MS : RETRY_BACKOFF_BASE_MS
  const max = slow ? SLOW_RETRY_BACKOFF_MAX_MS : RETRY_BACKOFF_MAX_MS
  if (retries <= 1) return base
  return Math.min(base * 2 ** (retries - 1), max)
}

/**
 * Push an op's next attempt out WITHOUT treating it as a failure: no retry
 * count, no lastError, no log. Used when an op cannot succeed yet because it
 * depends on another row that is still queued — e.g. a session whose task_id
 * points at a task create that hasn't reached the server (FK 23503/409).
 */
export function deferOp(userId: string, opId: string, delayMs: number): void {
  const ops = readQueue(userId)
  const idx = ops.findIndex((o) => o.id === opId)
  if (idx < 0) return
  ops[idx] = { ...ops[idx], nextRetryAt: Date.now() + delayMs }
  writeQueue(userId, ops)
}

/**
 * Drop backoff timers (retries/lastError are kept) so every queued op becomes
 * eligible again. Called on app start: a fresh session is exactly when the
 * server schema may have changed (the user just ran a migration), so the
 * queue should drain right away instead of waiting out a 30-minute timer.
 */
export function clearRetryBackoff(userId: string): void {
  const ops = readQueue(userId)
  let changed = false
  for (const o of ops) {
    if (o.nextRetryAt !== undefined) {
      o.nextRetryAt = undefined
      changed = true
    }
  }
  if (changed) writeQueue(userId, ops)
}

const STORAGE_PREFIX = 'focusflow:syncQueue:'

function key(userId: string) {
  return `${STORAGE_PREFIX}${userId}`
}

function safeParse(raw: string | null): SyncOp[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as SyncOp[]) : []
  } catch {
    return []
  }
}

export function readQueue(userId: string): SyncOp[] {
  if (typeof window === 'undefined') return []
  return safeParse(readStorage(key(userId)))
}

// Hard cap so a device that stays offline for days can't grow the queue
// without bound. Oldest ops are dropped first (newest state is what matters).
const MAX_QUEUE_OPS = 2000

export function writeQueue(userId: string, ops: SyncOp[]): void {
  if (typeof window === 'undefined') return
  const capped = ops.length > MAX_QUEUE_OPS ? ops.slice(ops.length - MAX_QUEUE_OPS) : ops
  try {
    if (capped.length === 0) window.localStorage.removeItem(key(userId))
    else window.localStorage.setItem(key(userId), JSON.stringify(capped))
  } catch (e) {
    // Storage can be full or blocked (private mode, quota). The in-memory app state is
    // unaffected and the next successful write persists the queue again, so a failure
    // here must not break the mutation that triggered it.
    console.warn('[sync] could not persist the sync queue:', e)
  }
}

export function enqueue(userId: string, op: Omit<SyncOp, 'id' | 'retries'>): void {
  if (UUID_ENTITIES.has(op.entity) && !isUuidEntityId(op.entityId)) {
    console.warn(`[sync] refused enqueue: ${op.entity} entityId is not a uuid (${op.entityId})`)
    return
  }
  const ops = readQueue(userId)
  // Coalesce: if a pending op for the same entityId+entity exists and the
  // incoming op is an update, merge payloads (LWW client side) instead of
  // appending a second op. For create→update, keep create with merged payload.
  // For *→delete, drop earlier ops for the same entityId and enqueue delete.
  // Failed ops (lastError set) coalesce too: pullAndMerge re-enqueues creates
  // for every local-only task on each pull — without this, each cycle would
  // append another duplicate op for the same row and log it again.
  if (op.type === 'delete') {
    const filtered = ops.filter((o) => !(o.entity === op.entity && o.entityId === op.entityId))
    // Pending sessions pointing at this task would fail with FK 23503 — the
    // server does ON DELETE SET NULL on pomodoro_sessions.task_id, so mirror
    // that here instead of letting them 409 on every pass forever.
    const patched =
      op.entity !== 'task'
        ? filtered
        : filtered.map((o) =>
            o.entity === 'session' &&
            (o.payload as { task_id?: string | null } | null)?.task_id === op.entityId
              ? {
                  ...o,
                  payload: {
                    ...(o.payload as Record<string, unknown>),
                    task_id: null,
                  },
                }
              : o,
          )
    // If the only thing in the queue was a create that never reached the
    // server, we can simply drop it — nothing to delete remotely.
    const hadOnlyCreate =
      ops.length !== filtered.length &&
      ops.every(
        (o) => !(o.entity === op.entity && o.entityId === op.entityId) || o.type === 'create',
      )
    if (hadOnlyCreate) {
      writeQueue(userId, patched)
      return
    }
    patched.push({ ...op, id: makeOpId(), retries: 0 })
    writeQueue(userId, patched)
    return
  }

  const isCoalescable = (o: SyncOp) =>
    o.entity === op.entity &&
    o.entityId === op.entityId &&
    (o.type === 'create' || o.type === 'update')

  const matches = ops.filter(isCoalescable)
  if (matches.length > 0) {
    // Newest payload wins; duplicate pending ops for the same row (including
    // ones left behind by earlier failed cycles) collapse into the first —
    // one row must never queue several pushes that each fail and log again.
    const payload = {
      ...matches.reduce<Record<string, unknown>>(
        (acc, o) => ({ ...acc, ...(o.payload as Record<string, unknown>) }),
        {},
      ),
      ...(op.payload as Record<string, unknown>),
    }
    const anyCreate = op.type === 'create' || matches.some((o) => o.type === 'create')
    const out: SyncOp[] = []
    let merged = false
    for (const o of ops) {
      if (!isCoalescable(o)) {
        out.push(o)
        continue
      }
      if (merged) continue // drop duplicate for the same row
      merged = true
      out.push({
        ...o, // keeps id, retries, lastError → log suppression intact
        type: anyCreate ? 'create' : op.type,
        payload,
        clientUpdatedAt: op.clientUpdatedAt,
        // Fresh payload deserves an immediate attempt: drop the backoff.
        // Hammer-proof because enqueue only fires on real changes (a user
        // edit or the once-per-startSync pull) — never on a timer.
        nextRetryAt: undefined,
      })
    }
    writeQueue(userId, out)
    return
  }

  ops.push({ ...op, id: makeOpId(), retries: 0 })
  writeQueue(userId, ops)
}

export function removeOp(userId: string, opId: string): void {
  writeQueue(
    userId,
    readQueue(userId).filter((o) => o.id !== opId),
  )
}

export function markOpError(userId: string, opId: string, error: string): void {
  const ops = readQueue(userId)
  const idx = ops.findIndex((o) => o.id === opId)
  if (idx < 0) return
  const failedOp = ops[idx]
  const retries = failedOp.retries + 1
  if (isPermanentError(error) && retries >= PERMANENT_ERROR_MAX_RETRIES) {
    appendDeadLetter(userId, { ...failedOp, retries, lastError: error }, error)
    ops.splice(idx, 1)
    writeQueue(userId, ops)
    console.warn(
      `[sync] moved op to dead letter after ${retries} permanent failures (${failedOp.entityId})`,
    )
    return
  }
  ops[idx] = {
    ...failedOp,
    retries,
    lastError: error,
    nextRetryAt: Date.now() + retryDelayMs(retries, isDeferredError(error)),
  }
  writeQueue(userId, ops)
}

export function queueSize(userId: string): number {
  return readQueue(userId).length
}

const FLUSH_ENTITY_ORDER: Record<SyncEntity, number> = {
  task: 0,
  cycle: 1,
  session: 2,
  notification: 3,
  setting: 4,
  profile: 5,
  quote: 6,
  quoteFlag: 7,
  quoteSettings: 8,
}

/** Order ops so dependencies are pushed before dependents (task → cycle → session). */
export function sortOpsForFlush(ops: SyncOp[]): SyncOp[] {
  return [...ops].sort((a, b) => {
    const da = FLUSH_ENTITY_ORDER[a.entity] - FLUSH_ENTITY_ORDER[b.entity]
    if (da !== 0) return da
    return 0
  })
}

function makeOpId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isUuidEntityId(id: string): boolean {
  return UUID_RE.test(id)
}
