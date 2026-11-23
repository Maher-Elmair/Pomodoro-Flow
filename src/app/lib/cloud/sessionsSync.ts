// PHASE-1 SEAM — pure mapping only (copied from the real sessionsSync.ts).
import type { TimerMode } from '@/app/domain/pomodoro/timer.types'

type DbSessionType = 'focus' | 'short_break' | 'long_break'

export function toDbSessionType(mode: TimerMode): DbSessionType {
  if (mode === 'pomodoro') return 'focus'
  if (mode === 'shortBreak') return 'short_break'
  return 'long_break'
}