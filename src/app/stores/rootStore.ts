import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { DEFAULT_SETTINGS } from '../domain/pomodoro/timer.types'
import { createSettingsSlice, type SettingsSlice } from './slices/settingsSlice'
import { createTasksSlice, type TasksSlice } from './slices/tasksSlice'
import { createStatsSlice, type StatsSlice } from './slices/statsSlice'
import { createNotificationsSlice, type NotificationsSlice } from './slices/notificationsSlice'
import { createUISlice, type UISlice } from './slices/uiSlice'
import { createTimerSlice, type TimerSlice } from './slices/timerSlice'
import { dateKey } from '../domain/stats/stats.rules'
import { isSelectable } from '../domain/tasks/task.rules'
import { capNotifications } from '../domain/notifications/notification.rules'
import { getDeviceId } from '../lib/cloud/realtime'
import { resetQuotesState } from '../store/useQuotesStore'

export type RootState = TimerSlice &
  TasksSlice &
  SettingsSlice &
  StatsSlice &
  NotificationsSlice &
  UISlice

export const useRootStore = create<RootState>()(
  persist(
    (...a) => ({
      ...createSettingsSlice(...a),
      ...createTasksSlice(...a),
      ...createUISlice(...a),
      ...createStatsSlice(...a),
      ...createNotificationsSlice(...a),
      ...createTimerSlice(...a),
    }),
    {
      name: 'focusflow-storage',
      version: 4,
      migrate: (persisted: unknown) => {
        const p = (persisted ?? {}) as Partial<RootState>
        const endsAt = typeof p.endsAt === 'number' ? p.endsAt : null
        const stillRunning = !!endsAt && endsAt > Date.now()
        return {
          ...p,
          settings: { ...DEFAULT_SETTINGS, ...(p.settings ?? {}) },
          sessionInProgress: stillRunning
            ? (p.sessionInProgress ?? true)
            : (p.sessionInProgress ?? false),
          isRunning: stillRunning,
          endsAt: stillRunning ? endsAt : null,
        } as RootState
      },
      partialize: (state) => ({
        tasks: state.tasks,
        settings: state.settings,
        totalSessions: state.totalSessions,
        sessionCount: state.sessionCount,
        sessionCountDate: state.sessionCountDate,
        sessionInProgress: state.sessionInProgress,
        mode: state.mode,
        timeLeft: state.timeLeft,
        endsAt: state.endsAt,
        isRunning: state.isRunning,
        timerOwnerDeviceId: state.timerOwnerDeviceId,
        timerOwnerTabId: state.timerOwnerTabId,
        timerRev: state.timerRev,
        activeTaskId: state.activeTaskId,
        dailyHistory: state.dailyHistory,
        sessionHistory: state.sessionHistory,
        notifications: state.notifications,
        dailyGoal: state.dailyGoal,
        weeklyGoal: state.weeklyGoal,
        monthlyGoal: state.monthlyGoal,
        soundVolume: state.soundVolume,
        activeSounds: state.activeSounds,
        userName: state.userName,
        sessionStartedAt: state.sessionStartedAt,
        currentCycleId: state.currentCycleId,
        settingsUpdatedAt: state.settingsUpdatedAt,
      }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<RootState>
        const settings = { ...DEFAULT_SETTINGS, ...current.settings, ...(p.settings ?? {}) }
        const now = Date.now()
        const endsAt = typeof p.endsAt === 'number' ? p.endsAt : null
        const stillRunning = !!p.isRunning && !!endsAt && endsAt > now
        const expiredInProgress = !!p.sessionInProgress && !!endsAt && endsAt <= now
        const ownerDevice = p.timerOwnerDeviceId ?? null
        let timeLeft = p.timeLeft ?? current.timeLeft
        // While running, `timeLeft` is only the paused value; the live countdown
        // comes from `endsAt`. Do NOT recompute it here: every rehydrate would
        // write a new value, fire a `storage` event in the other tab, and the
        // two tabs would rewrite each other forever.
        if (!stillRunning && expiredInProgress) timeLeft = 0
        const today = dateKey()
        const sessionCountDate = p.sessionCountDate ?? today
        const sessionCount =
          sessionCountDate === today
            ? (p.sessionCount ?? current.sessionCount)
            : (p.dailyHistory?.find((d) => d.date === today)?.sessions ?? 0)
        return {
          ...current,
          ...p,
          settings,
          notifications: capNotifications(p.notifications ?? current.notifications),
          dailyGoal: p.dailyGoal ?? settings.dailyGoal,
          endsAt: stillRunning ? endsAt : expiredInProgress ? endsAt : null,
          isRunning: stillRunning,
          timeLeft,
          isMirroring: !!ownerDevice && ownerDevice !== getDeviceId(),
          sessionCount,
          sessionCountDate: sessionCountDate === today ? sessionCountDate : today,
        }
      },
    },
  ),
)

// A finished / archived / deleted task must not stay selected in the timer.
// One watcher covers every path (checkbox, Edit Task status, auto-complete after
// the last pomodoro, realtime and cloud pulls).
function dropUnselectableActiveTask(s: RootState) {
  if (!s.activeTaskId) return
  const active = s.tasks.find((t) => t.id === s.activeTaskId)
  const gone = !active && s.tasks.length > 0
  if (gone || (active && !isSelectable(active))) {
    useRootStore.setState({ activeTaskId: null })
  }
}
useRootStore.subscribe(dropUnselectableActiveTask)
// Also clean what was persisted by an older version / another tab.
useRootStore.persist?.onFinishHydration?.((s) => dropUnselectableActiveTask(s))
dropUnselectableActiveTask(useRootStore.getState())

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === 'focusflow-storage') void useRootStore.persist.rehydrate()
  })
}

/**
 * Return the persisted device state to its signed-out (guest) defaults.
 *
 * Used when the local scope changes: a different account signs in, or the
 * signed-in account signs out. Deliberately bypasses the slice actions so no
 * cloud mutation is enqueued while the local data is being dropped.
 *
 * Guest-authored data is never dropped by callers without an explicit user
 * choice — see `accountScope.prepareLocalScopeForUser`.
 */
export function resetLocalState(): void {
  // Theme is a device preference, not account data — keep it to avoid a
  // light/dark flash when the device returns to guest mode.
  const theme = useRootStore.getState().settings.theme

  // Custom quotes, favorites and quote settings belong to the account too
  resetQuotesState()

  useRootStore.setState({
    tasks: [],
    activeTaskId: null,
    dailyHistory: [],
    sessionHistory: [],
    totalSessions: 0,
    dailyGoal: DEFAULT_SETTINGS.dailyGoal,
    weeklyGoal: 40,
    monthlyGoal: 160,
    notifications: [],
    mode: 'pomodoro',
    timeLeft: DEFAULT_SETTINGS.pomodoroDuration * 60,
    endsAt: null,
    isRunning: false,
    isMirroring: false,
    timerOwnerDeviceId: null,
    timerOwnerTabId: null,
    timerRev: 0,
    sessionCount: 0,
    sessionCountDate: dateKey(),
    sessionInProgress: false,
    sessionStartedAt: null,
    currentCycleId: null,
    settings: { ...DEFAULT_SETTINGS, theme },
    settingsUpdatedAt: null,
    soundVolume: 0.5,
    activeSounds: [],
    userName: 'Jordan Davis',
    completionModal: null,
    pendingTaskSwitch: null,
    noTaskWarning: false,
    isFocusMode: false,
    isSettingsOpen: false,
    isCommandPaletteOpen: false,
    isNotificationCenterOpen: false,
    isAccountPanelOpen: false,
  })
}
