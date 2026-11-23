import type { StateCreator } from 'zustand'
import type { CompletionModal } from '../../domain/pomodoro/timer.types'
import { playSound } from '../../services/sound.service'
import type { RootState } from '../rootStore'
import { enqueueOp } from '../../lib/cloud/sync'
import { getDeviceId } from '../../lib/cloud/realtime'

let volumeSyncTimer: ReturnType<typeof setTimeout> | null = null

export interface UISlice {
  activeSounds: string[]
  soundVolume: number
  isFocusMode: boolean
  isSettingsOpen: boolean
  completionModal: CompletionModal | null
  isCommandPaletteOpen: boolean
  isNotificationCenterOpen: boolean
  isAccountPanelOpen: boolean
  noTaskWarning: boolean
  pendingTaskSwitch: string | null
  userName: string
  toggleSound: (sound: string) => void
  setSoundVolume: (volume: number) => void
  setFocusMode: (enabled: boolean) => void
  setSettingsOpen: (open: boolean) => void
  setCompletionModal: (modal: CompletionModal | null) => void
  setCommandPaletteOpen: (open: boolean) => void
  setNotificationCenterOpen: (open: boolean) => void
  setAccountPanelOpen: (open: boolean) => void
  setNoTaskWarning: (open: boolean) => void
  setPendingTaskSwitch: (id: string | null) => void
  setUserName: (name: string) => void
}

export const createUISlice: StateCreator<RootState, [], [], UISlice> = (set, get) => ({
  activeSounds: [],
  soundVolume: 0.5,
  isFocusMode: false,
  isSettingsOpen: false,
  completionModal: null,
  isCommandPaletteOpen: false,
  isNotificationCenterOpen: false,
  isAccountPanelOpen: false,
  noTaskWarning: false,
  pendingTaskSwitch: null,
  userName: 'Jordan Davis',

  toggleSound: (sound) => {
    playSound('toggle')
    const allowMultiple = get().settings.allowMultipleAmbientSounds
    set((state) => {
      const isActive = state.activeSounds.includes(sound)
      if (isActive) {
        return { activeSounds: allowMultiple ? state.activeSounds.filter((s) => s !== sound) : [] }
      }
      return { activeSounds: allowMultiple ? [...state.activeSounds, sound] : [sound] }
    })
  },
  setSoundVolume: (soundVolume) => {
    const settingsUpdatedAt = new Date().toISOString()
    set({ soundVolume, settingsUpdatedAt })
    if (volumeSyncTimer) clearTimeout(volumeSyncTimer)
    volumeSyncTimer = setTimeout(() => {
      volumeSyncTimer = null
      const s = get()
      enqueueOp('setting', 'update', 'self', {
        settings: s.settings,
        dailyGoal: s.dailyGoal,
        weeklyGoal: s.weeklyGoal,
        monthlyGoal: s.monthlyGoal,
        soundVolume: s.soundVolume,
        userName: s.userName,
        settingsUpdatedAt: s.settingsUpdatedAt ?? settingsUpdatedAt,
        settingsUpdatedBy: getDeviceId(),
      })
    }, 500)
  },
  setFocusMode: (isFocusMode) => {
    const prev = get().isFocusMode
    set({ isFocusMode })
    if (isFocusMode !== prev) playSound(isFocusMode ? 'focusOn' : 'focusOff')
  },
  setSettingsOpen: (isSettingsOpen) => {
    set({ isSettingsOpen })
    playSound(isSettingsOpen ? 'tabSwitch' : 'click')
  },
  setCompletionModal: (completionModal) => set({ completionModal }),
  setCommandPaletteOpen: (isCommandPaletteOpen) => set({ isCommandPaletteOpen }),
  setNotificationCenterOpen: (isNotificationCenterOpen) => set({ isNotificationCenterOpen }),
  setAccountPanelOpen: (isAccountPanelOpen) => set({ isAccountPanelOpen }),
  setNoTaskWarning: (noTaskWarning) => set({ noTaskWarning }),
  setPendingTaskSwitch: (pendingTaskSwitch) => set({ pendingTaskSwitch }),
  setUserName: (userName) => set({ userName }),
})
