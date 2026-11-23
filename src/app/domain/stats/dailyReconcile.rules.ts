import type { DailyStats } from './stats.types'

/** Minimal shape of a queued session mutation (see syncQueue.SyncOp). */
export interface PendingSessionOp {
  entity: string
  type: 'create' | 'update' | 'delete'
  payload?: unknown
}

interface SessionPayload {
  session_type?: string
  duration_seconds?: number
  completed?: boolean
  local_date?: string | null
}

/**
 * Daily statistics every device shows for one account.
 *
 * `server` rows (written by DB triggers) are the single source of truth, so two
 * devices that pulled the same rows have the same days — and therefore the same
 * streak. The only local contribution is focus sessions that are still waiting
 * in the sync queue (the trigger has not counted them yet), added on top.
 *
 * `keepOlderThan`: when the server window is limited (e.g. latest 60 days),
 * local days strictly older than this date are kept as they are.
 */
export function reconcileDaily(
  server: DailyStats[],
  local: DailyStats[],
  pending: PendingSessionOp[],
  keepOlderThan: string | null = null,
): DailyStats[] {
  const map = new Map<string, DailyStats>()
  if (keepOlderThan) {
    for (const d of local) if (d.date < keepOlderThan) map.set(d.date, { ...d })
  }
  for (const d of server) map.set(d.date, { ...d })

  for (const op of pending) {
    if (op.entity !== 'session' || op.type !== 'create') continue
    const p = (op.payload ?? {}) as SessionPayload
    if (p.session_type !== 'focus' || p.completed === false || !p.local_date) continue
    const minutes = Math.max(0, Math.round((p.duration_seconds ?? 0) / 60))
    const cur = map.get(p.local_date) ?? { date: p.local_date, sessions: 0, focusMinutes: 0 }
    map.set(p.local_date, {
      ...cur,
      sessions: cur.sessions + 1,
      focusMinutes: cur.focusMinutes + minutes,
    })
  }
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date))
}
