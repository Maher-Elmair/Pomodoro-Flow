import type { ActiveTimerSnapshot } from './settingsSync'

export interface LocalTimerView {
  timerRev: number
  mode: string
  isRunning: boolean
  timeLeft: number
}

/**
 * Decide whether a timer snapshot read from the server must replace this
 * device's timer state.
 *
 * - Higher revision → a newer command exists (from any device) → apply.
 * - Lower revision  → stale (old pull, reconnect with old data) → ignore.
 * - Same revision   → both devices issued a command at once; the server holds the
 *   one that was written last, so converge on it if our state differs.
 */
export function shouldApplySnapshot(t: ActiveTimerSnapshot, local: LocalTimerView): boolean {
  const localRev = local.timerRev ?? 0
  if (t.rev > localRev) return true
  if (t.rev < localRev) return false
  if (t.mode !== local.mode || t.isRunning !== local.isRunning) return true
  if (!t.isRunning && t.timeLeft !== local.timeLeft) return true
  return false
}

export function snapshotKeyOf(t: ActiveTimerSnapshot): string {
  return `${t.deviceId}|${t.rev}|${t.updatedAt}|${t.isRunning}|${t.mode}|${t.timeLeft}`
}

/**
 * Absolute end time on THIS device's clock.
 *
 * `fresh` snapshots (just broadcast) carry the time that was left at send time
 * (sender clock − sender clock), which is counted from now on our own clock, so
 * two devices whose system clocks differ still show the same countdown. Older
 * snapshots (sign-in / reload) fall back to the absolute end time.
 */
export function endsAtForSnapshot(
  t: ActiveTimerSnapshot,
  fresh: boolean,
  now = Date.now(),
): number | null {
  if (!t.isRunning) return null
  const sentAt = Date.parse(t.updatedAt)
  if (fresh && t.endsAt != null && Number.isFinite(sentAt)) {
    return now + Math.max(0, t.endsAt - sentAt)
  }
  return (
    t.endsAt ?? (Number.isFinite(sentAt) ? sentAt + t.timeLeft * 1000 : now + t.timeLeft * 1000)
  )
}
