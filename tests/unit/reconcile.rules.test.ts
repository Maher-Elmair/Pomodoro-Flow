import { describe, it, expect } from 'vitest'
import { reconcileDaily } from '@/app/domain/stats/dailyReconcile.rules'
import { computeStreak, dateKey } from '@/app/domain/stats/stats.rules'
import {
  reconcileNotifications,
  capNotifications,
} from '@/app/domain/notifications/notification.rules'
import type { NotificationItem } from '@/app/domain/notifications/notification.types'

const day = (offset: number) => {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return dateKey(d)
}

describe('reconcileDaily', () => {
  const server = [
    { date: day(-1), sessions: 2, focusMinutes: 50 },
    { date: day(0), sessions: 1, focusMinutes: 25 },
  ]

  it('two devices with different local leftovers end with the same days and streak', () => {
    const deviceA = [{ date: day(-3), sessions: 4, focusMinutes: 100 }, ...server]
    const deviceB = [{ date: day(0), sessions: 9, focusMinutes: 225 }]
    const a = reconcileDaily(server, deviceA, [])
    const b = reconcileDaily(server, deviceB, [])
    expect(a).toEqual(b)
    expect(computeStreak(a, 0)).toBe(computeStreak(b, 0))
    expect(computeStreak(a, 0)).toBe(2)
  })

  it('adds only focus sessions still queued for upload', () => {
    const pending = [
      {
        entity: 'session',
        type: 'create' as const,
        payload: {
          session_type: 'focus',
          duration_seconds: 1500,
          completed: true,
          local_date: day(0),
        },
      },
      {
        entity: 'session',
        type: 'create' as const,
        payload: {
          session_type: 'short_break',
          duration_seconds: 300,
          completed: true,
          local_date: day(0),
        },
      },
    ]
    const r = reconcileDaily(server, [], pending)
    expect(r.find((d) => d.date === day(0))).toMatchObject({ sessions: 2, focusMinutes: 50 })
  })

  it('keeps local days older than a limited server window', () => {
    const old = { date: day(-90), sessions: 3, focusMinutes: 75 }
    expect(reconcileDaily(server, [old], [], day(-60))).toContainEqual(old)
  })
})

const n = (id: string, minsAgo: number, read = false): NotificationItem => ({
  id,
  type: 'session_complete',
  title: 't',
  message: 'm',
  read,
  timestamp: new Date(Date.now() - minsAgo * 60_000).toISOString(),
})

describe('reconcileNotifications', () => {
  it('does not resurrect notifications cleared on another device', () => {
    const r = reconcileNotifications([n('a', 1)], [n('a', 1), n('gone', 5)], [])
    expect(r.map((x) => x.id)).toEqual(['a'])
  })

  it('keeps local notifications that are still waiting to upload', () => {
    const r = reconcileNotifications(
      [n('a', 5)],
      [n('new', 1)],
      [{ entity: 'notification', type: 'create', entityId: 'new' }],
    )
    expect(r.map((x) => x.id)).toEqual(['new', 'a'])
  })

  it('respects pending dismissals and pending read marks', () => {
    const r = reconcileNotifications(
      [n('a', 1), n('b', 2)],
      [],
      [
        { entity: 'notification', type: 'delete', entityId: 'a' },
        { entity: 'notification', type: 'update', entityId: 'b', payload: { read: true } },
      ],
    )
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ id: 'b', read: true })
  })

  it('caps at 99, newest first', () => {
    const many = Array.from({ length: 130 }, (_, i) => n(`id${i}`, i))
    const r = capNotifications(many)
    expect(r).toHaveLength(99)
    expect(r[0].id).toBe('id0')
  })
})
