import type { DailyStats, SessionHistoryItem } from './stats.types'

/** Local-timezone YYYY-MM-DD key. Never use toISOString() — it shifts to UTC
 *  and misfiles sessions logged just after local midnight. */
export function dateKey(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function todayIso(date: Date = new Date()): string {
  return dateKey(date)
}

/** Today's sessions / focus minutes / goal % — single source for every card. */
export function todayStats(
  history: DailyStats[],
  dailyGoal: number,
  now: Date = new Date(),
): { date: string; sessions: number; focusMinutes: number; pct: number } {
  const date = dateKey(now)
  const entry = history.find((d) => d.date === date)
  const sessions = entry?.sessions ?? 0
  const focusMinutes = entry?.focusMinutes ?? 0
  const pct = dailyGoal > 0 ? Math.min(100, Math.round((sessions / dailyGoal) * 100)) : 0
  return { date, sessions, focusMinutes, pct }
}

/** Consecutive days ending today/yesterday with ≥1 session. */
export function computeStreak(history: DailyStats[], todaySessionsDelta: number): number {
  const map = new Map(history.map((d) => [d.date, d.sessions]))
  const today = new Date()
  const todayStr = todayIso(today)
  const effectiveToday = (map.get(todayStr) ?? 0) + todaySessionsDelta
  let streak = 0
  const cursor = new Date(today)
  if (effectiveToday > 0) {
    streak = 1
    cursor.setDate(cursor.getDate() - 1)
  } else {
    cursor.setDate(cursor.getDate() - 1)
  }
  while (true) {
    const key = todayIso(cursor)
    if ((map.get(key) ?? 0) > 0) {
      streak += 1
      cursor.setDate(cursor.getDate() - 1)
    } else break
  }
  return streak
}

export function appendDailyPomodoro(history: DailyStats[], minutes: number): DailyStats[] {
  const day = todayIso()
  const idx = history.findIndex((d) => d.date === day)
  if (idx >= 0) {
    const next = [...history]
    next[idx] = {
      ...next[idx],
      sessions: next[idx].sessions + 1,
      focusMinutes: next[idx].focusMinutes + minutes,
    }
    return next
  }
  return [...history, { date: day, sessions: 1, focusMinutes: minutes }]
}

import { MAX_SESSION_HISTORY } from '../../../limits'

export function pushHistory(
  history: SessionHistoryItem[],
  item: SessionHistoryItem,
  max = MAX_SESSION_HISTORY,
): SessionHistoryItem[] {
  return [item, ...history].slice(0, max)
}

/** Local ids used before the canonical session id was shared with Supabase. */
const LEGACY_LOCAL_HISTORY_PREFIX = 'hist-'

export function isLegacyLocalHistoryId(id: string): boolean {
  return id.startsWith(LEGACY_LOCAL_HISTORY_PREFIX)
}

/**
 * Remove legacy local history rows that are the same session as a canonical
 * (uuid) row.
 *
 * Before P-03 the store recorded a completed session as `hist-<timestamp>`
 * while the same session was pushed to Supabase under a fresh uuid, so the
 * first pull showed both entries. Only legacy ids are eligible for removal,
 * and only when a canonical row of the same mode finished within
 * `toleranceMs`. Matching is one-to-one, so a canonical row removes at most
 * one legacy row — two real sessions are never collapsed.
 */
export function dedupeHistory(
  history: SessionHistoryItem[],
  toleranceMs = 2000,
): SessionHistoryItem[] {
  const canonical = history.filter((item) => !isLegacyLocalHistoryId(item.id))
  const claimed = new Set<string>()
  const seenIds = new Set<string>()
  const result: SessionHistoryItem[] = []

  for (const item of history) {
    if (seenIds.has(item.id)) continue

    if (isLegacyLocalHistoryId(item.id)) {
      const completedAt = Date.parse(item.completedAt)
      const duplicate = canonical.find((other) => {
        if (claimed.has(other.id) || other.mode !== item.mode) return false
        const otherCompletedAt = Date.parse(other.completedAt)
        if (!Number.isFinite(completedAt) || !Number.isFinite(otherCompletedAt)) return false
        return Math.abs(otherCompletedAt - completedAt) <= toleranceMs
      })
      if (duplicate) {
        claimed.add(duplicate.id)
        continue
      }
    }

    seenIds.add(item.id)
    result.push(item)
  }

  return result
}
