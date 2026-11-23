// ─────────────────────────────────────────────────────────────────────────────
// Pure merge/replace logic for backup files. No store, no I/O — easy to test.
// ─────────────────────────────────────────────────────────────────────────────

import type { BackupFile } from './backup.schema'

export type ImportMode = 'merge' | 'replace'

interface Identified {
  id: string
}
interface Dated {
  date: string
  sessions: number
  focusMinutes: number
}

/** Merge two id-keyed lists — incoming rows win on id collision. */
export function mergeById<T extends Identified>(current: T[], incoming: T[]): T[] {
  const map = new Map<string, T>()
  for (const item of current) map.set(item.id, item)
  for (const item of incoming) map.set(item.id, item)
  return [...map.values()]
}

/** Merge daily stats by date, keeping the larger counters for each day. */
export function mergeDaily<T extends Dated>(current: T[], incoming: T[]): T[] {
  const map = new Map<string, T>()
  for (const d of current) map.set(d.date, d)
  for (const d of incoming) {
    const existing = map.get(d.date)
    map.set(
      d.date,
      existing
        ? {
            ...existing,
            sessions: Math.max(existing.sessions, d.sessions),
            focusMinutes: Math.max(existing.focusMinutes, d.focusMinutes),
          }
        : d,
    )
  }
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date))
}

/** Human-readable summary of a backup file, used by the import preview. */
export function summarize(file: BackupFile) {
  return {
    tasks: file.data.tasks.length,
    sessions: file.data.sessions.length,
    days: file.data.dailyHistory.length,
    achievements: file.data.achievements.length,
    exportedAt: file.exportedAt,
  }
}
