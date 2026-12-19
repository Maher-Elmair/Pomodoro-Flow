import { useEffect } from 'react'
import { useStore } from '../../stores/useStore'
import { remainingSeconds } from '../../domain/pomodoro/timer.rules'
import { completeExpiredTimer } from '../../lib/timerCompletion'
import { startTimerTicker } from '../../lib/timerTicks'

function formatTitle(remaining: number, mode: string, running: boolean): string {
  if (!running) return 'PomodoroFlow'
  const m = Math.floor(remaining / 60)
    .toString()
    .padStart(2, '0')
  const sec = (remaining % 60).toString().padStart(2, '0')
  const modeLabel = mode === 'pomodoro' ? 'Focus' : mode === 'shortBreak' ? 'Break' : 'Long Break'
  return `${m}:${sec} · ${modeLabel} — PomodoroFlow`
}

export function TimerController() {
  const isRunning = useStore((s) => s.isRunning)
  const sessionInProgress = useStore((s) => s.sessionInProgress)
  const endsAt = useStore((s) => s.endsAt)

  useEffect(() => {
    const tick = () => {
      const s = useStore.getState()
      const remaining = s.isRunning && s.endsAt != null ? remainingSeconds(s.endsAt) : s.timeLeft
      document.title = formatTitle(remaining, s.mode, s.isRunning)

      // Idempotent: finishes an expired session once (see timerCompletion.ts).
      completeExpiredTimer()
    }

    if (!isRunning && !sessionInProgress) {
      document.title = 'PomodoroFlow'
      return
    }

    return startTimerTicker(tick)
  }, [isRunning, sessionInProgress, endsAt])

  return null
}
