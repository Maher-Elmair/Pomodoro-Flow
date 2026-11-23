import type { StateCreator } from 'zustand'
import type { DailyStats, SessionHistoryItem } from '../../domain/stats/stats.types'
import type { RootState } from '../rootStore'
import { enqueueOp } from '../../lib/cloud/sync'
import { getDeviceId } from '../../lib/cloud/realtime'

export interface StatsSlice {
  dailyHistory: DailyStats[]
  sessionHistory: SessionHistoryItem[]
  totalSessions: number
  dailyGoal: number
  weeklyGoal: number
  monthlyGoal: number
  settingsUpdatedAt: string | null
  updateGoals: (goals: { daily?: number; weekly?: number; monthly?: number }) => void
}

export const createStatsSlice: StateCreator<RootState, [], [], StatsSlice> = (set, get) => ({
  dailyHistory: [],
  sessionHistory: [],
  totalSessions: 0,
  dailyGoal: 8,
  weeklyGoal: 40,
  monthlyGoal: 160,
  settingsUpdatedAt: null,
  updateGoals: (goals) => {
    const settingsUpdatedAt = new Date().toISOString()
    set((state) => ({
      dailyGoal: goals.daily ?? state.dailyGoal,
      weeklyGoal: goals.weekly ?? state.weeklyGoal,
      monthlyGoal: goals.monthly ?? state.monthlyGoal,
      settings:
        goals.daily !== undefined ? { ...state.settings, dailyGoal: goals.daily } : state.settings,
      settingsUpdatedAt,
    }))
    const s = get()
    enqueueOp('setting', 'update', 'self', {
      settings: s.settings,
      dailyGoal: s.dailyGoal,
      weeklyGoal: s.weeklyGoal,
      monthlyGoal: s.monthlyGoal,
      soundVolume: s.soundVolume,
      userName: s.userName,
      settingsUpdatedAt,
      settingsUpdatedBy: getDeviceId(),
    })
  },
})
