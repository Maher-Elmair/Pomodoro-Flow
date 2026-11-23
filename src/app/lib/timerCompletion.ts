import { useStore } from '../store/useStore'
import { getDeviceId } from './cloud/realtime'
import type { RootState } from '../stores/rootStore'

/** True when a running (or just-reloaded in-progress) session has reached 00:00. */
export function isTimerExpired(s: RootState, now = Date.now()): boolean {
  if (s.endsAt == null) return false
  if (s.isRunning) return s.endsAt <= now
  return s.sessionInProgress && s.timeLeft <= 0
}

let completing = false
let mirrorExpiredSince = 0

/** How long a mirroring device waits for the owner to finish the session. */
export const MIRROR_GRACE_MS = 4000

async function finishUnderLock(): Promise<void> {
  // Another tab may already have finished this session: read the latest
  // persisted state first so the same session is never completed twice.
  try {
    await useStore.persist?.rehydrate?.()
  } catch {
    /* storage unavailable — fall back to in-memory state */
  }
  const s = useStore.getState()
  if (!isTimerExpired(s)) return
  s.completeSession()
}

/**
 * Called by the ticker. Finishes an expired session exactly once:
 *  - only one tab per browser may do it (Web Lock, taken only for the moment of
 *    completion — never held — so a stale tab can no longer block 00:00 forever);
 *  - a mirroring device gives the owner a short grace period, then takes over,
 *    so the timer can never hang at 00:00 when the owner is offline.
 */
export function completeExpiredTimer(): void {
  const s = useStore.getState()
  if (!isTimerExpired(s)) {
    mirrorExpiredSince = 0
    return
  }
  if (s.isMirroring) {
    const now = Date.now()
    if (!mirrorExpiredSince) mirrorExpiredSince = now
    if (now - mirrorExpiredSince < MIRROR_GRACE_MS) return
    useStore.setState({ isMirroring: false, timerOwnerDeviceId: getDeviceId() })
  }
  if (completing) return
  completing = true
  mirrorExpiredSince = 0

  const run = async () => {
    try {
      await finishUnderLock()
    } finally {
      completing = false
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.locks?.request === 'function') {
    void navigator.locks
      .request('focusflow-timer-complete', { ifAvailable: true }, async (lock) => {
        if (lock) await run()
        else completing = false // another tab is completing it; its state reaches us via storage
      })
      .catch(() => {
        completing = false
      })
  } else {
    void run()
  }
}
