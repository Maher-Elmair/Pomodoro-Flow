// ─────────────────────────────────────────────────────────────────────────────
// Per-account set of row ids known to exist on the server (one set per entity).
//
// The store is device-wide, but server rows belong to an account, so the set
// is namespaced by user id (like `focusflow:syncQueue:<userId>`). Account
// transitions in `accountScope.ts` reset the store, not this metadata: the set
// describes the server, not the device, and must survive so a later sign-in can
// tell "deleted on another device" apart from "created locally while offline".
// ─────────────────────────────────────────────────────────────────────────────

function storage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function createSyncedIdStore(prefix: string) {
  const keyOf = (userId: string) => `${prefix}${userId}`

  function read(userId: string): Set<string> {
    const s = storage()
    if (!s) return new Set()
    try {
      const raw = s.getItem(keyOf(userId))
      if (!raw) return new Set()
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed)) return new Set()
      return new Set(parsed.filter((v): v is string => typeof v === 'string'))
    } catch {
      return new Set()
    }
  }

  function write(userId: string, ids: Iterable<string>): void {
    const s = storage()
    if (!s) return
    try {
      const list = [...new Set(ids)]
      if (list.length === 0) s.removeItem(keyOf(userId))
      else s.setItem(keyOf(userId), JSON.stringify(list))
    } catch {
      /* storage full/unavailable — the merge falls back to "new local row" */
    }
  }

  /** Record a row that a successful create/update push just put on the server. */
  function add(userId: string, id: string): void {
    const ids = read(userId)
    if (ids.has(id)) return
    ids.add(id)
    write(userId, ids)
  }

  return { key: keyOf, read, write, add }
}
