import type { ShortcutMap } from '../shortcuts/shortcuts'
import { DEFAULT_SHORTCUTS } from '../shortcuts/shortcuts'

export type TimerMode = 'pomodoro' | 'shortBreak' | 'longBreak'

export type HeaderPosition = 'top' | 'left' | 'right' | 'bottom'

export const HEADER_POSITIONS: readonly HeaderPosition[] = ['top', 'left', 'right', 'bottom']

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
  /** Where the docked header sits on medium and large screens. Small screens use the bottom bar. */
  headerPosition: HeaderPosition
  /** Replaces the docked header with a floating round button on every screen size. */
  headerFloating: boolean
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
  headerPosition: 'top',
  headerFloating: false,
  requireTaskForSession: true,
  theme: 'dark',
  dailyGoal: 8,
  idleDetectionEnabled: false,
  idleTimeoutMinutes: 10,
  allowMultipleAmbientSounds: false,
  shortcuts: DEFAULT_SHORTCUTS,
}
