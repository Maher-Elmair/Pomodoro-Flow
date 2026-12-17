import { describe, it, expect } from 'vitest'
import {
  shouldApplySnapshot,
  endsAtForSnapshot,
  type LocalTimerView,
} from '@/app/lib/cloud/timerSnapshot.rules'
import { deterministicUuid } from '@/app/lib/deterministicId'
import type { ActiveTimerSnapshot } from '@/app/lib/cloud/settingsSync'

const snap = (over: Partial<ActiveTimerSnapshot> = {}): ActiveTimerSnapshot => ({
  deviceId: 'A',
  mode: 'pomodoro',
  timeLeft: 1500,
  endsAt: 1_000_000 + 1500_000,
  isRunning: true,
  sessionInProgress: true,
  sessionStartedAt: null,
  activeTaskId: null,
  sessionCount: 0,
  rev: 5,
  updatedAt: new Date(1_000_000).toISOString(),
  ...over,
})
const local = (over: Partial<LocalTimerView> = {}): LocalTimerView => ({
  timerRev: 4,
  mode: 'pomodoro',
  isRunning: true,
  timeLeft: 1500,
  ...over,
})

describe('shouldApplySnapshot', () => {
  it('applies a newer command, ignores a stale one', () => {
    expect(shouldApplySnapshot(snap({ rev: 6 }), local({ timerRev: 5 }))).toBe(true)
    expect(shouldApplySnapshot(snap({ rev: 3 }), local({ timerRev: 5 }))).toBe(false)
  })

  it('a Pause (higher rev) from the other device always wins over a stale running state', () => {
    const pause = snap({ rev: 7, isRunning: false, endsAt: null, timeLeft: 1203 })
    expect(shouldApplySnapshot(pause, local({ timerRev: 6, isRunning: true }))).toBe(true)
  })

  it('same revision: converges on the server value only when states differ', () => {
    expect(shouldApplySnapshot(snap({ rev: 5 }), local({ timerRev: 5 }))).toBe(false)
    expect(shouldApplySnapshot(snap({ rev: 5, isRunning: false }), local({ timerRev: 5 }))).toBe(
      true,
    )
  })

  it('two devices racing end on the same state', () => {
    // A and B both issue rev 6; the server keeps the one written last (B's pause).
    const serverFinal = snap({
      rev: 6,
      deviceId: 'B',
      isRunning: false,
      timeLeft: 900,
      endsAt: null,
    })
    const deviceA = local({ timerRev: 6, isRunning: true }) // A had started
    const deviceB = local({ timerRev: 6, isRunning: false, timeLeft: 900 }) // B paused
    expect(shouldApplySnapshot(serverFinal, deviceA)).toBe(true)
    expect(shouldApplySnapshot(serverFinal, deviceB)).toBe(false)
  })
})

describe('endsAtForSnapshot', () => {
  it('ignores the sender clock offset for fresh snapshots', () => {
    // Sender clock is 90 s ahead of ours: absolute endsAt would be wrong by 90 s.
    const sent = 5_000_000
    const t = snap({ updatedAt: new Date(sent).toISOString(), endsAt: sent + 600_000 })
    const ourNow = sent - 90_000 + 300 // we receive 300 ms later by OUR clock
    expect(endsAtForSnapshot(t, true, ourNow)! - ourNow).toBe(600_000)
  })
  it('paused snapshot has no end time', () => {
    expect(endsAtForSnapshot(snap({ isRunning: false }), true)).toBeNull()
  })
})

describe('deterministicUuid', () => {
  it('is stable, uuid-shaped and input sensitive', () => {
    const a = deterministicUuid('session|2026-10-29T10:00:00.000Z|pomodoro')
    expect(a).toBe(deterministicUuid('session|2026-10-29T10:00:00.000Z|pomodoro'))
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(a).not.toBe(deterministicUuid('session|2026-10-29T10:00:01.000Z|pomodoro'))
  })
})
