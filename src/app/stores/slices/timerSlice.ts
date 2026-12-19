import type { StateCreator } from 'zustand'
import type { TimerMode } from '../../domain/pomodoro/timer.types'
import {
  durationsFor,
  minutesFor,
  nextBreakMode,
  remainingSeconds,
} from '../../domain/pomodoro/timer.rules'
import { incrementPomodoro, isSelectable, shouldAutoComplete } from '../../domain/tasks/task.rules'
import { appendDailyPomodoro, dateKey, pushHistory } from '../../domain/stats/stats.rules'
import {
  breakCompleteNotif,
  pushNotification,
  sessionCompleteNotif,
} from '../../domain/notifications/notification.factory'
import { playSound, playTimerSessionEndSound } from '../../services/sound.service'
import { dispatchNoTaskEvent, notifySessionEnd } from '../../services/browserNotification.service'
import { enqueueTaskOp, newUuid } from '../../services/sync.service'
import { enqueueOp } from '../../lib/cloud/sync'
import { toDbSessionType } from '../../lib/cloud/sessionsSync'
import { markLocalTimerOwner } from '../../lib/cloud/realtime'
import { getDeviceId } from '../../lib/deviceId'
import { getTabId } from '../../lib/timerTab'
import { deterministicUuid } from '../../lib/deterministicId'
import type { RootState } from '../rootStore'
import type { SessionHistoryItem } from '../../domain/stats/stats.types'
import type { ActiveTimerSnapshot } from '../../lib/cloud/settingsSync'

// Broadcast the current timer snapshot to user_settings.extra.activeTimer so
// other signed-in devices can mirror it read-only. Called on transitions only
// (start/pause/reset/mode-switch/complete), never on per-second ticks.
let lastBroadcastAt = 0
let lastBroadcastHash = ''

// A mirroring device never completes on its own (see timerCompletion.ts for the
// grace-period takeover). Cross-tab / cross-device exclusivity is handled by the
// caller, and double recording is impossible anyway because every device derives
// the SAME session id for the same session.
export function canCompleteTimer(state: RootState): boolean {
  return !state.isMirroring
}

// Registered by the slice so broadcastTimer() can stamp a new monotonically
// increasing revision on every command (start / pause / reset / mode switch…).
// The newest revision wins on every device — wall clocks are never compared.
let nextRev: () => number = () => 0

function snapshotOf(state: RootState): ActiveTimerSnapshot {
  return {
    deviceId: getDeviceId(),
    mode: state.mode,
    timeLeft: state.timeLeft,
    endsAt: state.endsAt,
    isRunning: state.isRunning,
    sessionInProgress: state.sessionInProgress,
    sessionStartedAt: state.sessionStartedAt,
    activeTaskId: state.activeTaskId,
    sessionCount: state.sessionCount,
    rev: nextRev(),
    updatedAt: new Date().toISOString(),
  }
}

export function broadcastTimer(state: RootState): void {
  markLocalTimerOwner()
  const now = Date.now()
  const at = snapshotOf(state)
  const hash = `${at.deviceId}|${at.mode}|${at.timeLeft}|${at.endsAt}|${at.isRunning}|${at.sessionInProgress}|${at.sessionStartedAt}|${at.activeTaskId}|${at.sessionCount}`
  if (hash === lastBroadcastHash && now - lastBroadcastAt < 1500) {
    return
  }
  lastBroadcastHash = hash
  lastBroadcastAt = now
  enqueueOp('setting', 'update', 'self', {
    timerOnly: true,
    activeTimer: at,
  })
}

export interface TimerSlice {
  mode: TimerMode
  timeLeft: number
  endsAt: number | null
  isRunning: boolean
  isMirroring: boolean
  timerOwnerDeviceId: string | null
  timerOwnerTabId: string | null
  /** Revision of the last timer command seen/sent (newest wins across devices). */
  timerRev: number
  sessionCount: number
  sessionCountDate: string
  sessionInProgress: boolean
  sessionStartedAt: string | null
  currentCycleId: string | null
  setMode: (mode: TimerMode) => void
  setTimeLeft: (time: number) => void
  setIsRunning: (running: boolean) => void
  requestStart: () => void
  completeSession: () => void
  resetTimer: () => void
}

function claimOwner(timeLeft: number, running: boolean): Partial<RootState> {
  return {
    isRunning: running,
    endsAt: running ? Date.now() + timeLeft * 1000 : null,
    timerOwnerDeviceId: getDeviceId(),
    timerOwnerTabId: getTabId(),
    isMirroring: false,
  }
}

export const createTimerSlice: StateCreator<RootState, [], [], TimerSlice> = (set, get) => {
  nextRev = () => {
    const rev = (get().timerRev ?? 0) + 1
    set({ timerRev: rev } as Partial<RootState>)
    return rev
  }
  return {
    mode: 'pomodoro',
    timeLeft: 25 * 60,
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

    setMode: (mode) => {
      const state = get()
      const durations = durationsFor(state.settings)
      set({
        mode,
        timeLeft: durations[mode],
        endsAt: null,
        isRunning: false,
        sessionInProgress: false,
        sessionStartedAt: null,
        ...claimOwner(durations[mode], false),
      })
      if (state.mode !== mode) playSound('modeSwitch')
      broadcastTimer(get())
    },

    setTimeLeft: (timeLeft) => {
      const current = get().timeLeft
      if (current === timeLeft) return
      set({ timeLeft })
    },

    setIsRunning: (isRunning) => {
      const prev = get().isRunning
      if (isRunning === prev) return
      if (isRunning) {
        const timeLeft = get().timeLeft
        set(claimOwner(timeLeft, true) as RootState)
        playSound('start')
      } else {
        const endsAt = get().endsAt
        const remaining = endsAt != null ? remainingSeconds(endsAt) : get().timeLeft
        set({
          isRunning: false,
          endsAt: null,
          timeLeft: remaining,
          timerOwnerDeviceId: getDeviceId(),
          timerOwnerTabId: getTabId(),
          isMirroring: false,
        })
        playSound('pause')
      }
      broadcastTimer(get())
    },

    requestStart: () => {
      const state = get()
      if (state.isRunning) {
        state.setIsRunning(false)
        return
      }
      if (
        state.mode === 'pomodoro' &&
        state.settings.requireTaskForSession &&
        !state.sessionInProgress
      ) {
        const active = state.tasks.find((t) => t.id === state.activeTaskId)
        if (!isSelectable(active)) {
          dispatchNoTaskEvent()
          set({ noTaskWarning: true })
          return
        }
      }
      const patch: Partial<RootState> = { sessionInProgress: true }
      if (!state.sessionStartedAt) patch.sessionStartedAt = new Date().toISOString()
      set(patch as RootState)
      state.setIsRunning(true)
    },

    resetTimer: () => {
      const state = get()
      const durations = durationsFor(state.settings)
      set({
        timeLeft: durations[state.mode],
        endsAt: null,
        isRunning: false,
        sessionInProgress: false,
        sessionStartedAt: null,
        ...claimOwner(durations[state.mode], false),
      })
      playSound('reset')
      broadcastTimer(get())
    },

    completeSession: () => {
      const state = get()
      if (!canCompleteTimer(state)) return

      const { mode, sessionCount, sessionCountDate, totalSessions, activeTaskId, tasks, settings } =
        state

      // Same session ⇒ same id on every device/tab. If this session is already in
      // the history (another tab/device finished it first), only advance the state
      // below — never record, count or notify it a second time.
      const sessionKey = state.sessionStartedAt ? `${state.sessionStartedAt}|${mode}` : null
      const sessionId = sessionKey ? deterministicUuid(`session|${sessionKey}`) : newUuid()
      const alreadyRecorded = state.sessionHistory.some((h) => h.id === sessionId)

      if (!alreadyRecorded) {
        playTimerSessionEndSound(mode, settings)
        notifySessionEnd(mode, settings.notificationsEnabled)
      }

      if (alreadyRecorded) {
        // Advance only: the session is already counted, so skip history, stats,
        // task progress, cycle rows, notifications and the completion modal.
        const nowIso2 = new Date().toISOString()
        if (mode === 'pomodoro') {
          const nextMode = nextBreakMode(sessionCount)
          const nextTime =
            nextMode === 'longBreak'
              ? settings.longBreakDuration * 60
              : settings.shortBreakDuration * 60
          const auto = settings.autoStartBreaks
          set({
            isRunning: auto,
            endsAt: auto ? Date.now() + nextTime * 1000 : null,
            sessionInProgress: auto,
            sessionStartedAt: auto ? nowIso2 : null,
            mode: auto ? nextMode : 'pomodoro',
            timeLeft: auto ? nextTime : settings.pomodoroDuration * 60,
            timerOwnerDeviceId: getDeviceId(),
            timerOwnerTabId: getTabId(),
            isMirroring: false,
          })
        } else {
          const auto = settings.autoStartSessions
          const pomo = settings.pomodoroDuration * 60
          set({
            mode: 'pomodoro',
            timeLeft: pomo,
            isRunning: auto,
            endsAt: auto ? Date.now() + pomo * 1000 : null,
            sessionInProgress: auto,
            sessionStartedAt: auto ? nowIso2 : null,
            timerOwnerDeviceId: getDeviceId(),
            timerOwnerTabId: getTabId(),
            isMirroring: false,
          })
        }
        broadcastTimer(get())
        return
      }

      const activeTask = tasks.find((t) => t.id === activeTaskId)
      const nowIso = new Date().toISOString()
      const startedAt = state.sessionStartedAt ?? nowIso
      const durationSeconds = Math.max(1, minutesFor(mode, settings) * 60)
      const today = dateKey()
      const rolled = sessionCountDate !== today

      const histItem: SessionHistoryItem = {
        id: sessionId,
        taskId: activeTaskId,
        taskTitle: activeTask?.title ?? null,
        mode,
        duration: minutesFor(mode, settings),
        completedAt: nowIso,
      }
      const newSessionHistory = pushHistory(state.sessionHistory, histItem)

      if (mode === 'pomodoro') {
        const newCount = rolled ? 1 : sessionCount + 1
        const newTotal = totalSessions + 1
        const updatedTasks = activeTaskId
          ? tasks.map((t) => (t.id === activeTaskId ? incrementPomodoro(t, nowIso) : t))
          : tasks
        if (activeTaskId) {
          const t = updatedTasks.find((x) => x.id === activeTaskId)
          if (t)
            enqueueTaskOp('update', activeTaskId, {
              completedPomodoros: t.completedPomodoros,
              updatedAt: nowIso,
            })
        }

        const positionInCycle = ((newCount - 1) % 4) + 1
        let cycleId = rolled ? null : state.currentCycleId
        if (positionInCycle === 1) {
          cycleId = deterministicUuid(`cycle|${sessionId}`)
          enqueueOp('cycle', 'create', cycleId, {
            id: cycleId,
            cycle_number: Math.ceil(newCount / 4),
            completed_sessions: 0,
            started_at: startedAt,
            ended_at: null,
          })
        }

        enqueueOp('session', 'create', sessionId, {
          id: sessionId,
          task_id: activeTaskId,
          cycle_id: cycleId,
          session_type: toDbSessionType(mode),
          duration_seconds: durationSeconds,
          started_at: startedAt,
          ended_at: nowIso,
          completed: true,
          interrupted: false,
          local_date: dateKey(new Date(startedAt)),
        })

        let nextCycleId: string | null = cycleId
        if (positionInCycle === 4 && cycleId) {
          enqueueOp('cycle', 'update', cycleId, {
            ended_at: nowIso,
            completed_sessions: 4,
          })
          nextCycleId = null
        }

        const newHistory = appendDailyPomodoro(state.dailyHistory, settings.pomodoroDuration)
        const nextMode = nextBreakMode(newCount)
        const nextTime =
          nextMode === 'longBreak'
            ? settings.longBreakDuration * 60
            : settings.shortBreakDuration * 60
        const notif = {
          ...sessionCompleteNotif(activeTask?.title ?? null),
          id: deterministicUuid(`notif|${sessionId}`),
        }
        enqueueOp('notification', 'create', notif.id, notif)

        const nextCompleted = activeTask ? activeTask.completedPomodoros + 1 : 0
        const autoBreak = settings.autoStartBreaks

        set({
          sessionCount: newCount,
          sessionCountDate: today,
          totalSessions: newTotal,
          tasks: updatedTasks,
          dailyHistory: newHistory,
          sessionHistory: newSessionHistory,
          notifications: pushNotification(state.notifications, notif),
          isRunning: autoBreak,
          endsAt: autoBreak ? Date.now() + nextTime * 1000 : null,
          sessionInProgress: autoBreak,
          sessionStartedAt: autoBreak ? nowIso : null,
          currentCycleId: nextCycleId,
          mode: autoBreak ? nextMode : 'pomodoro',
          timeLeft: autoBreak ? nextTime : settings.pomodoroDuration * 60,
          timerOwnerDeviceId: getDeviceId(),
          timerOwnerTabId: getTabId(),
          isMirroring: false,
          completionModal: {
            show: true,
            taskTitle: activeTask?.title ?? null,
            taskId: activeTaskId,
            duration: settings.pomodoroDuration,
            nextMode,
            taskCompleted: shouldAutoComplete(activeTask, nextCompleted),
          },
        })
      } else {
        enqueueOp('session', 'create', sessionId, {
          id: sessionId,
          task_id: null,
          cycle_id: null,
          session_type: toDbSessionType(mode),
          duration_seconds: durationSeconds,
          started_at: startedAt,
          ended_at: nowIso,
          completed: true,
          interrupted: false,
          local_date: dateKey(new Date(startedAt)),
        })

        const notif = { ...breakCompleteNotif(), id: deterministicUuid(`notif|${sessionId}`) }
        enqueueOp('notification', 'create', notif.id, notif)
        const autoStart = settings.autoStartSessions
        const pomo = settings.pomodoroDuration * 60
        set({
          mode: 'pomodoro',
          timeLeft: pomo,
          isRunning: autoStart,
          endsAt: autoStart ? Date.now() + pomo * 1000 : null,
          sessionInProgress: autoStart,
          sessionStartedAt: autoStart ? nowIso : null,
          sessionHistory: newSessionHistory,
          notifications: pushNotification(state.notifications, notif),
          timerOwnerDeviceId: getDeviceId(),
          timerOwnerTabId: getTabId(),
          isMirroring: false,
        })
      }
      broadcastTimer(get())
    },
  }
}
