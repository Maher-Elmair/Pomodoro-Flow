import { describe, expect, it } from 'vitest'

import { mergeById, mergeDaily, summarize } from '../../src/app/domain/backup/backup.rules'
import type { BackupFile } from '../../src/app/domain/backup/backup.schema'
import type { DailyStats } from '../../src/app/domain/stats/stats.types'

describe('mergeById', () => {
  it('unions both lists and lets incoming rows win on id collision', () => {
    const current = [
      { id: 'a', title: 'old a' },
      { id: 'b', title: 'old b' },
    ]
    const incoming = [
      { id: 'b', title: 'new b' },
      { id: 'c', title: 'new c' },
    ]

    const merged = mergeById(current, incoming)

    expect(merged).toHaveLength(3)
    expect(merged.find((r) => r.id === 'b')?.title).toBe('new b')
    expect(merged.find((r) => r.id === 'a')?.title).toBe('old a')
    expect(merged.find((r) => r.id === 'c')?.title).toBe('new c')
    expect(current).toHaveLength(2)
    expect(incoming).toHaveLength(2)
  })
})

describe('mergeDaily', () => {
  it('keeps the larger counters per day and sorts by date', () => {
    const current = [{ date: '2026-06-02', sessions: 2, focusMinutes: 50 }]
    const incoming = [
      { date: '2026-06-01', sessions: 1, focusMinutes: 25 },
      { date: '2026-06-02', sessions: 1, focusMinutes: 80 },
    ]

    const merged = mergeDaily(current, incoming)

    expect(merged.map((d) => d.date)).toEqual(['2026-06-01', '2026-06-02'])
    expect(merged[1]).toMatchObject({ sessions: 2, focusMinutes: 80 })
    expect(current[0]).toEqual({ date: '2026-06-02', sessions: 2, focusMinutes: 50 })
  })
})

/**
 * `refreshDailyStats` (realtime) selects only the latest 60 rows. These tests
 * exercise the merge it uses against a store that already holds far more.
 */
describe('realtime daily-statistics refresh', () => {
  function dayKey(daysAgo: number): string {
    const date = new Date(Date.UTC(2026, 5, 10))
    date.setUTCDate(date.getUTCDate() - daysAgo)
    return date.toISOString().slice(0, 10)
  }

  function makeHistory(days: number): DailyStats[] {
    return Array.from({ length: days }, (_, index) => {
      const daysAgo = days - 1 - index // oldest first
      return { date: dayKey(daysAgo), sessions: 1, focusMinutes: 25 }
    })
  }

  it('keeps all 200 local days when the latest 60 are refreshed', () => {
    const current = makeHistory(200)
    const incoming = current.slice(-60).map((d) => ({
      ...d,
      sessions: d.sessions + 1,
      focusMinutes: d.focusMinutes + 25,
    }))

    const merged = mergeDaily(current, incoming)

    expect(merged).toHaveLength(200)
    expect(merged.map((d) => d.date)).toEqual(current.map((d) => d.date))

    // Days outside the fetched window are untouched.
    expect(merged[0]).toEqual(current[0])
    expect(merged[139]).toEqual(current[139])

    // Refreshed days take the newer counters.
    expect(merged[199]).toMatchObject({ sessions: 2, focusMinutes: 50 })

    // No day is duplicated, and the input is not mutated.
    expect(new Set(merged.map((d) => d.date)).size).toBe(200)
    expect(current[199]).toEqual({ date: dayKey(0), sessions: 1, focusMinutes: 25 })
  })

  it('does not drop older days when the refresh returns no rows', () => {
    const current = makeHistory(200)
    expect(mergeDaily(current, [])).toHaveLength(200)
  })
})

describe('summarize', () => {
  it('reports the counts of each list plus the export timestamp', () => {
    const file = {
      exportedAt: '2026-06-10T10:00:00.000Z',
      data: {
        tasks: [{ id: 't1' }, { id: 't2' }],
        sessions: [{ id: 's1' }],
        dailyHistory: [{ date: '2026-06-10' }],
        achievements: [],
      },
    } as unknown as BackupFile

    expect(summarize(file)).toEqual({
      tasks: 2,
      sessions: 1,
      days: 1,
      achievements: 0,
      exportedAt: '2026-06-10T10:00:00.000Z',
    })
  })
})
