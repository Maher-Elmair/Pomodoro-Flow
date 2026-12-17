// ─────────────────────────────────────────────────────────────────────────────
// Per-account set of task ids known to exist on the server.
//
// The store is device-wide, but server rows belong to an account, so the set
// is namespaced by user id (like `focusflow:syncQueue:<userId>`). Account
// transitions in `accountScope.ts` reset the store, not this metadata: the set
// describes the server, not the device, and must survive so a later sign-in can
// tell "deleted on another device" apart from "created locally while offline".
// ─────────────────────────────────────────────────────────────────────────────

const STORAGE_PREFIX = 'focusflow:syncedTaskIds:'

export function syncedTaskIdsKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId}`
}

function storage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function readSyncedTaskIds(userId: string): Set<string> {
  const s = storage()
  if (!s) return new Set()
  try {
    const raw = s.getItem(syncedTaskIdsKey(userId))
    if (!raw) return new Set()
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((v): v is string => typeof v === 'string'))
  } catch {
    return new Set()
  }
}

export function writeSyncedTaskIds(userId: string, ids: Iterable<string>): void {
  const s = storage()
  if (!s) return
  try {
    const list = [...new Set(ids)]
    if (list.length === 0) s.removeItem(syncedTaskIdsKey(userId))
    else s.setItem(syncedTaskIdsKey(userId), JSON.stringify(list))
  } catch {
    /* storage full/unavailable — the merge falls back to "new local task" */
  }
}

/** Record a row that a successful create/update push just put on the server. */
export function addSyncedTaskId(userId: string, id: string): void {
  const ids = readSyncedTaskIds(userId)
  if (ids.has(id)) return
  ids.add(id)
  writeSyncedTaskIds(userId, ids)
}
