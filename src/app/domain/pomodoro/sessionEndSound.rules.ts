import type { TimerMode } from './timer.types'

export type SessionEndSoundChoice = 'none' | 'ui-complete' | 'ui-notify' | 'alert'

export interface SessionEndSoundSettings {
  soundEnabled: boolean
  uiSoundsEnabled: boolean
}

/**
 * Pick at most one completion sound when the timer reaches zero.
 * UI melodies take precedence when both toggles are on so users never hear
 * the alert tone and the UI jingle stacked.
 */
export function sessionEndSoundChoice(
  mode: TimerMode,
  settings: SessionEndSoundSettings,
): SessionEndSoundChoice {
  const focus = mode === 'pomodoro'
  if (settings.uiSoundsEnabled) {
    return focus ? 'ui-complete' : 'ui-notify'
  }
  if (settings.soundEnabled) return 'alert'
  return 'none'
}
