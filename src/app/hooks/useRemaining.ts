
import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore'
import { remainingSeconds } from '../domain/pomodoro/timer.rules'
import { subscribeTimerTicks } from '../lib/timerTicks'

/** Display remaining seconds from `endsAt` without writing the store every tick. */
export function useRemaining(): number {
  const isRunning = useStore((s) => s.isRunning)
  const endsAt = useStore((s) => s.endsAt)
  const timeLeft = useStore((s) => s.timeLeft)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!isRunning || endsAt == null) return

    return subscribeTimerTicks(() => setNow(Date.now()))
  }, [isRunning, endsAt])

  if (isRunning && endsAt != null) return remainingSeconds(endsAt, now)
  return timeLeft
}
