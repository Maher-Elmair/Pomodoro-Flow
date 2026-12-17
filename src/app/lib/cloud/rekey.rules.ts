// ─────────────────────────────────────────────────────────────────────────────
// Re-keying local rows (pure).
//
// Every row id is a primary key shared by ALL accounts. Data that was kept on the
// device from account A has ids that already exist in A's cloud rows, so uploading
// it as account B would be refused by the database. When the user imports it into
// B it therefore has to become new rows: same content, new ids, with every
// reference (a session's task, the active task) pointing at the new ids.
//
// `sessionCreatePayload` also lives here: it turns a history entry into the row the
// server stores, so imported sessions count in the account's statistics.
// ─────────────────────────────────────────────────────────────────────────────

import type { Task } from '@/app/domain/tasks/task.types'
import type { SessionHistoryItem } from '@/app/domain/stats/stats.types'
import type { TimerMode } from '@/app/domain/pomodoro/timer.types'

export interface RekeyInput {
  tasks: Task[]
  sessionHistory: SessionHistoryItem[]
  activeTaskId: string | null
  pendingTaskSwitch: string | null
}

export function rekeyLocalRows(input: RekeyInput, makeId: () => string): RekeyInput {
  const taskIds = new Map<string, string>()
  const tasks = input.tasks.map((t) => {
    const id = makeId()
    taskIds.set(t.id, id)
    return { ...t, id }
  })
  const mapTask = (id: string | null): string | null => (id ? (taskIds.get(id) ?? null) : null)
  const sessionHistory = input.sessionHistory.map((s) => ({
    ...s,
    id: makeId(),
    taskId: mapTask(s.taskId),
  }))
  return {
    tasks,
    sessionHistory,
    activeTaskId: mapTask(input.activeTaskId),
    pendingTaskSwitch: mapTask(input.pendingTaskSwitch),
  }
}

type DbSessionType = 'focus' | 'short_break' | 'long_break'

const SESSION_TYPE: Record<TimerMode, DbSessionType> = {
  pomodoro: 'focus',
  shortBreak: 'short_break',
  longBreak: 'long_break',
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Local calendar day (YYYY-MM-DD) of a moment, the way the timer stamps its sessions. */
function localDay(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** The `pomodoro_sessions` row for a finished session that only exists in local history. */
export function sessionCreatePayload(item: SessionHistoryItem, knownTaskIds: ReadonlySet<string>) {
  const endedMs = Date.parse(item.completedAt)
  const seconds = Math.max(1, Math.round(item.duration * 60))
  const startedMs = (Number.isNaN(endedMs) ? Date.now() : endedMs) - seconds * 1000
  return {
    id: item.id,
    task_id: item.taskId && knownTaskIds.has(item.taskId) ? item.taskId : null,
    cycle_id: null,
    session_type: SESSION_TYPE[item.mode] ?? 'focus',
    duration_seconds: seconds,
    started_at: new Date(startedMs).toISOString(),
    ended_at: Number.isNaN(endedMs) ? new Date().toISOString() : new Date(endedMs).toISOString(),
    completed: true,
    interrupted: false,
    local_date: localDay(startedMs),
  }
}
