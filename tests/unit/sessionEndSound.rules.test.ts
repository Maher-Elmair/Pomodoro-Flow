import { describe, expect, it } from 'vitest'

import { sessionEndSoundChoice } from '../../src/app/domain/pomodoro/sessionEndSound.rules'

describe('sessionEndSoundChoice — one sound when the timer hits zero', () => {
  it('prefers UI completion melody when both toggles are on (focus)', () => {
    expect(sessionEndSoundChoice('pomodoro', { soundEnabled: true, uiSoundsEnabled: true })).toBe(
      'ui-complete',
    )
  })

  it('uses alert tone when only sound alerts are on', () => {
    expect(sessionEndSoundChoice('pomodoro', { soundEnabled: true, uiSoundsEnabled: false })).toBe(
      'alert',
    )
  })

  it('uses UI melody when only UI sounds are on', () => {
    expect(sessionEndSoundChoice('pomodoro', { soundEnabled: false, uiSoundsEnabled: true })).toBe(
      'ui-complete',
    )
  })

  it('is silent when both are off', () => {
    expect(sessionEndSoundChoice('pomodoro', { soundEnabled: false, uiSoundsEnabled: false })).toBe(
      'none',
    )
  })

  it('uses notify for break end when UI sounds are on', () => {
    expect(sessionEndSoundChoice('shortBreak', { soundEnabled: true, uiSoundsEnabled: true })).toBe(
      'ui-notify',
    )
  })

  it('uses alert for break end when only sound alerts are on', () => {
    expect(sessionEndSoundChoice('longBreak', { soundEnabled: true, uiSoundsEnabled: false })).toBe(
      'alert',
    )
  })
})
