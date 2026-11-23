// PHASE-1 SEAM — type only (timerSlice imports it). Real file replaces this in phase 10.
export interface ActiveTimerSnapshot {
  deviceId: string
  mode: 'pomodoro' | 'shortBreak' | 'longBreak'
  timeLeft: number
  endsAt: number | null
  isRunning: boolean
  sessionInProgress: boolean
  sessionStartedAt: string | null
  activeTaskId: string | null
  sessionCount: number
  /** Monotonic command counter — the highest revision wins on every device. */
  rev: number
  updatedAt: string
}