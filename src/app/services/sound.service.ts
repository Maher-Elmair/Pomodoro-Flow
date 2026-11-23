import { playSessionEndSound, playUiSound, type SoundName } from '../lib/sounds'
import type { TimerMode } from '../domain/pomodoro/timer.types'

export function playSound(name: SoundName): void {
  playUiSound(name)
}

export function playTimerSessionEndSound(
  mode: TimerMode,
  settings: { soundEnabled: boolean; uiSoundsEnabled: boolean },
): void {
  playSessionEndSound(mode, settings)
}

export type { SoundName }
