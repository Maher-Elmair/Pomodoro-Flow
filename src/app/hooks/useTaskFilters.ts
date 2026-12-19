import { useMemo } from 'react'
import type { Task } from '../stores/useStore'
import type { FilterType } from '../components/tasks/taskUi'

export interface TaskCounts {
  all: number
  active: number
  done: number
  archived: number
}

const isActiveStatus = (t: Task) => t.status !== 'completed' && t.status !== 'archived'

/**
 * Derives the visible task list and per-filter counts.
 *
 * Ordering contract (unchanged from the previous inline implementation):
 *  • "active"   → focus task first, then the user's manual order.
 *  • "all"      → Focus → Active → Done → Archived, inner order preserved.
 *  • done/archived → plain filter.
 *
 * Never mutates the source array: every branch builds a new list.
 *
 * Note: this is pure on purpose (no `performance.now()` / logging during
 * render), which is what the React Compiler lint rule `react-hooks/purity`
 * requires. Use the React DevTools Profiler to measure it instead.
 */
export function useTaskFilters(tasks: Task[], filter: FilterType, activeTaskId: string | null) {
  const counts = useMemo<TaskCounts>(() => {
    let active = 0,
      done = 0,
      archived = 0
    for (const t of tasks) {
      if (t.status === 'completed') done += 1
      else if (t.status === 'archived') archived += 1
      else active += 1
    }
    return { all: tasks.length, active, done, archived }
  }, [tasks])

  const filteredTasks = useMemo(() => {
    if (filter === 'active') {
      const list = tasks.filter(isActiveStatus)
      return [
        ...list.filter((t) => t.id === activeTaskId),
        ...list.filter((t) => t.id !== activeTaskId),
      ]
    }
    if (filter === 'done') {
      return tasks.filter((t) => t.status === 'completed')
    }
    if (filter === 'archived') {
      return tasks.filter((t) => t.status === 'archived')
    }

    const focus: Task[] = []
    const active: Task[] = []
    const done: Task[] = []
    const archived: Task[] = []
    for (const t of tasks) {
      if (t.id === activeTaskId && isActiveStatus(t)) focus.push(t)
      else if (t.status === 'completed') done.push(t)
      else if (t.status === 'archived') archived.push(t)
      else active.push(t)
    }
    return [...focus, ...active, ...done, ...archived]
  }, [tasks, filter, activeTaskId])

  return { counts, filteredTasks }
}
