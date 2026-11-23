import type { StateCreator } from 'zustand'
import type { Settings } from '../../domain/pomodoro/timer.types'
import { DEFAULT_SETTINGS } from '../../domain/pomodoro/timer.types'
import { durationsFor } from '../../domain/pomodoro/timer.rules'
import type { RootState } from '../rootStore'
import { enqueueOp } from '../../lib/cloud/sync'
import { getDeviceId } from '../../lib/cloud/realtime'

export interface SettingsSlice {
  settings: Settings
  updateSettings: (partial: Partial<Settings>) => void
}

export const createSettingsSlice: StateCreator<RootState, [], [], SettingsSlice> = (set, get) => ({
  settings: DEFAULT_SETTINGS,
  updateSettings: (partial) => {
    const state = get()
    const updated: Settings = { ...state.settings, ...partial }
    const settingsUpdatedAt = new Date().toISOString()
    const patch: Partial<RootState> = { settings: updated, settingsUpdatedAt }
    if (partial.dailyGoal !== undefined) patch.dailyGoal = partial.dailyGoal
    if (partial.allowMultipleAmbientSounds === false && state.activeSounds.length > 1) {
      patch.activeSounds = state.activeSounds.slice(0, 1)
    }
    // Never silently rewrite an in-progress (running or paused) session; the
    // new duration applies from the next session.
    if (!state.isRunning && !state.sessionInProgress) {
      patch.timeLeft = durationsFor(updated)[state.mode]
    }
    set(patch as RootState)
    const next = get()
    enqueueOp('setting', 'update', 'self', {
      settings: updated,
      dailyGoal: next.dailyGoal,
      weeklyGoal: next.weeklyGoal,
      monthlyGoal: next.monthlyGoal,
      soundVolume: next.soundVolume,
      userName: next.userName,
      settingsUpdatedAt,
      settingsUpdatedBy: getDeviceId(),
    })
  },
})
