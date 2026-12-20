import type { ShortcutMap } from '../shortcuts/shortcuts'
import { DEFAULT_SHORTCUTS } from '../shortcuts/shortcuts'

export type TimerMode = 'pomodoro' | 'shortBreak' | 'longBreak'

export interface Settings {
  pomodoroDuration: number
  shortBreakDuration: number
  longBreakDuration: number
  autoStartBreaks: boolean
  autoStartSessions: boolean
  notificationsEnabled: boolean
  soundEnabled: boolean
  uiSoundsEnabled: boolean
  hoverSoundsEnabled: boolean
  tooltipsEnabled: boolean
  requireTaskForSession: boolean
  theme: 'dark' | 'light' | 'system'
  dailyGoal: number
  idleDetectionEnabled: boolean
  idleTimeoutMinutes: number
  allowMultipleAmbientSounds: boolean
  shortcuts: ShortcutMap
}

export interface CompletionModal {
  show: boolean
  taskTitle: string | null
  taskId: string | null
  duration: number
  nextMode: TimerMode
  taskCompleted: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  pomodoroDuration: 25,
  shortBreakDuration: 5,
  longBreakDuration: 15,
  autoStartBreaks: false,
  autoStartSessions: false,
  notificationsEnabled: true,
  soundEnabled: true,
  uiSoundsEnabled: true,
  hoverSoundsEnabled: false,
  tooltipsEnabled: true,
  requireTaskForSession: true,
  theme: 'dark',
  dailyGoal: 8,
  idleDetectionEnabled: false,
  idleTimeoutMinutes: 10,
  allowMultipleAmbientSounds: false,
  shortcuts: DEFAULT_SHORTCUTS,
}
