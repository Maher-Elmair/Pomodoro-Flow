
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  appendDailyPomodoro,
  computeStreak,
  dateKey,
  dedupeHistory,
  pushHistory,
  todayIso,
} from '../../src/app/domain/stats/stats.rules'
import type { DailyStats, SessionHistoryItem } from '../../src/app/domain/stats/stats.types'

function day(date: string, sessions: number, focusMinutes = sessions * 25): DailyStats {
  return { date, sessions, focusMinutes }
}

function historyItem(id: string): SessionHistoryItem {
  return {
    id,
    taskId: null,
    taskTitle: null,
    mode: 'pomodoro',
    duration: 25,
    completedAt: '2026-06-10T09:25:00.000Z',
  }
}

describe('dateKey / todayIso', () => {
  it('formats the LOCAL calendar date with zero padding', () => {
    expect(dateKey(new Date(2026, 0, 5))).toBe('2026-01-05')
    expect(dateKey(new Date(2026, 11, 31))).toBe('2026-12-31')
  })

  it('does not shift dates logged just after local midnight', () => {
    // 00:30 local time — toISOString() would move this back a day in UTC+ zones.
    expect(todayIso(new Date(2026, 5, 1, 0, 30))).toBe('2026-06-01')
  })
})

describe('computeStreak', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 5, 10, 12, 0, 0))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('counts consecutive days ending today', () => {
    const history = [day('2026-06-10', 1), day('2026-06-09', 2), day('2026-06-08', 3)]
    expect(computeStreak(history, 0)).toBe(3)
  })

  it('counts a session completed today even before it is persisted', () => {
    const history = [day('2026-06-09', 1), day('2026-06-08', 1)]
    expect(computeStreak(history, 1)).toBe(3)
  })

  it('falls back to a streak ending yesterday when today has no session', () => {
    const history = [day('2026-06-09', 1), day('2026-06-08', 1)]
    expect(computeStreak(history, 0)).toBe(2)
  })

  it('stops at the first gap', () => {
    const history = [day('2026-06-10', 1), day('2026-06-08', 1)]
    expect(computeStreak(history, 0)).toBe(1)
  })

  it('returns 0 with no history and no session today', () => {
    expect(computeStreak([], 0)).toBe(0)
  })
})

describe('appendDailyPomodoro', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 5, 10, 15, 0, 0))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('increments the existing row for today without mutating the input', () => {
    const history = [day('2026-06-10', 1, 25)]
    const next = appendDailyPomodoro(history, 25)

    expect(next[0]).toEqual({ date: '2026-06-10', sessions: 2, focusMinutes: 50 })
    expect(history[0]).toEqual({ date: '2026-06-10', sessions: 1, focusMinutes: 25 })
    expect(next).not.toBe(history)
  })

  it('appends a new row when today has no entry', () => {
    const next = appendDailyPomodoro([day('2026-06-09', 1)], 30)

    expect(next).toHaveLength(2)
    expect(next[1]).toEqual({ date: '2026-06-10', sessions: 1, focusMinutes: 30 })
  })
})

describe('pushHistory', () => {
  it('prepends the newest item', () => {
    const history = [historyItem('a'), historyItem('b')]
    expect(pushHistory(history, historyItem('c')).map((h) => h.id)).toEqual(['c', 'a', 'b'])
  })

  it('caps the list at max, dropping the oldest', () => {
    const history = [historyItem('a'), historyItem('b')]
    expect(pushHistory(history, historyItem('c'), 2).map((h) => h.id)).toEqual(['c', 'a'])
  })
})

function session(overrides: Partial<SessionHistoryItem> & { id: string }): SessionHistoryItem {
  return {
    taskId: null,
    taskTitle: null,
    mode: 'pomodoro',
    duration: 25,
    completedAt: '2026-06-10T09:25:00.000Z',
    ...overrides,
  }
}

/** Mirrors the pullSecondary merge: remote rows plus local rows the server has
 *  not returned yet, then the compatibility dedupe. */
function mergeAfterPull(
  remote: SessionHistoryItem[],
  local: SessionHistoryItem[],
): SessionHistoryItem[] {
  const remoteIds = new Set(remote.map((s) => s.id))
  const localOnly = local.filter((s) => !remoteIds.has(s.id))
  return dedupeHistory([...remote, ...localOnly]).sort((a, b) =>
    a.completedAt < b.completedAt ? 1 : -1,
  )
}

describe('dedupeHistory', () => {
  it('keeps one entry after completing a session, syncing and reloading', () => {
    // completeSession now stores the canonical id locally and pushes the same
    // id to Supabase; a pull therefore returns the very same session.
    const canonical = session({
      id: '2f8d4e3a-1c11-4d8e-9f21-6a7b8c9d0e1f',
      completedAt: '2026-06-10T09:25:00.000Z',
    })
    const localAfterCompletion = [canonical]

    const afterPull = mergeAfterPull([canonical], localAfterCompletion)
    expect(afterPull).toHaveLength(1)
    expect(afterPull[0].id).toBe(canonical.id)

    // Reloading/pulling again must not grow the list.
    expect(mergeAfterPull([canonical], afterPull)).toHaveLength(1)
  })

  it('removes a legacy hist-… duplicate of the canonical remote session', () => {
    // Pre-P-03 local row was stored under a timestamp id and pushed with a
    // uuid; ended_at can differ from the local timestamp by a fraction of a
    // second, hence the tolerance.
    const merged = dedupeHistory([
      session({
        id: '8b0c2d4e-aaaa-4bbb-8ccc-1234567890ab',
        completedAt: '2026-06-10T09:25:00.650Z',
      }),
      session({ id: 'hist-1750000000000', completedAt: '2026-06-10T09:25:00.000Z' }),
    ])
    expect(merged.map((s) => s.id)).toEqual(['8b0c2d4e-aaaa-4bbb-8ccc-1234567890ab'])
  })

  it('keeps legacy rows that are a different mode or outside the tolerance', () => {
    const merged = dedupeHistory([
      session({ id: 'uuid-1', mode: 'pomodoro', completedAt: '2026-06-10T09:25:00.000Z' }),
      session({ id: 'hist-a', mode: 'shortBreak', completedAt: '2026-06-10T09:25:00.000Z' }),
      session({ id: 'hist-b', mode: 'pomodoro', completedAt: '2026-06-10T09:25:04.000Z' }),
    ])
    expect(merged).toHaveLength(3)
  })

  it('never collapses two real (uuid) sessions completed close together', () => {
    const merged = dedupeHistory([
      session({ id: 'uuid-1', completedAt: '2026-06-10T09:25:00.000Z' }),
      session({ id: 'uuid-2', completedAt: '2026-06-10T09:25:00.500Z' }),
    ])
    expect(merged.map((s) => s.id)).toEqual(['uuid-1', 'uuid-2'])
  })

  it('keeps an unmatched legacy row until its cloud copy arrives', () => {
    const legacy = session({ id: 'hist-1' })
    expect(mergeAfterPull([], [legacy]).map((s) => s.id)).toEqual(['hist-1'])
  })

  it('matches each canonical row at most once (one-to-one)', () => {
    const merged = dedupeHistory([
      session({ id: 'uuid-1', completedAt: '2026-06-10T09:25:00.000Z' }),
      session({ id: 'hist-a', completedAt: '2026-06-10T09:25:00.500Z' }),
      session({ id: 'hist-b', completedAt: '2026-06-10T09:25:01.000Z' }),
    ])
    // One canonical row absorbs one legacy row; the other legacy row is kept.
    expect(merged).toHaveLength(2)
    expect(merged.filter((s) => s.id.startsWith('hist-'))).toHaveLength(1)
  })

  it('drops exact duplicate ids', () => {
    const item = session({ id: 'uuid-1' })
    expect(dedupeHistory([item, { ...item }])).toHaveLength(1)
  })

  it('keeps legacy rows with an unparseable completedAt', () => {
    const merged = dedupeHistory([
      session({ id: 'uuid-1' }),
      session({ id: 'hist-1', completedAt: 'not-a-date' }),
    ])
    expect(merged).toHaveLength(2)
  })
})
