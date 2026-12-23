import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Plus } from 'lucide-react'
import { motion, AnimatePresence } from 'motion/react'
import { useStore, type Task } from '../../stores/useStore'
import { Tooltip, TooltipContent, TooltipHotkey, TooltipTrigger } from '../ui/tooltip'
import { playUiSound } from '../../lib/sounds'
import { AddTaskForm } from './AddTaskForm'
import { EditTaskSheet } from './EditTaskSheet'
import { TaskList } from './TaskList'
import { FILTER_LABELS, timestampsForStatus, type FilterType } from './taskUi'
import { useTaskFilters } from '../../hooks/useTaskFilters'

/* -------------------------------------------------------------------------- */
/*  Constants                                                                 */
/* -------------------------------------------------------------------------- */

const FILTERS: readonly FilterType[] = ['all', 'active', 'done', 'archived']
const DEFAULT_FILTER: FilterType = 'active'
// Fired from anywhere in the app (e.g. the "N" hotkey) to open the add form.
const OPEN_ADD_TASK_EVENT = 'open-add-task'

/* -------------------------------------------------------------------------- */
/*  Dev-only helpers                                                          */
/* -------------------------------------------------------------------------- */

/** Logs render counts in dev to surface accidental re-renders (timer ticks, notifications). */
function useRenderCounter(label: string, details: string) {
  const count = useRef(0)
  // No dependency array on purpose: runs after every commit. The ref is only
  // read and written inside the effect, never during render.
  useEffect(() => {
    if (process.env.NODE_ENV === 'production') return
    count.current += 1
    console.debug(`[perf] ${label} render #${count.current} (${details})`)
  })
}

/* -------------------------------------------------------------------------- */
/*  Presentational pieces                                                     */
/* -------------------------------------------------------------------------- */

interface FilterTabsProps {
  value: FilterType
  counts: Record<FilterType, number>
  onChange: (filter: FilterType) => void
}

const FilterTabs = memo(function FilterTabs({ value, counts, onChange }: FilterTabsProps) {
  return (
    // Scrolls sideways on very narrow screens instead of wrapping or overflowing.
    <div
      role="group"
      aria-label="Filter tasks"
      className="-mr-1 flex min-w-0 gap-1 overflow-x-auto pr-1 scrollbar-none [&::-webkit-scrollbar]:hidden"
    >
      {FILTERS.map((f) => {
        const selected = value === f
        return (
          <motion.button
            key={f}
            type="button"
            aria-pressed={selected}
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.94 }}
            onHoverStart={() => playUiSound('hover')}
            onClick={() => {
              if (selected) return
              onChange(f)
              playUiSound('click')
            }}
            className={`focus-visible:ring-ring/50 flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[0.7rem] outline-none transition-colors focus-visible:ring-2 ${
              selected
                ? 'bg-secondary text-foreground'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {FILTER_LABELS[f]}
            <span
              className={`rounded-full px-1.5 text-[0.6rem] tabular-nums ${
                selected ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground'
              }`}
            >
              {counts[f]}
            </span>
          </motion.button>
        )
      })}
    </div>
  )
})

function AddTaskButton({ onClick }: { onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <motion.button
          type="button"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          whileHover={{ scale: 1.01, y: -1 }}
          whileTap={{ scale: 0.985 }}
          onHoverStart={() => playUiSound('hover')}
          onClick={onClick}
          data-tour="add-task"
          aria-keyshortcuts="N"
          className="border-border text-muted-foreground hover:border-primary/40 hover:bg-primary/5 hover:text-primary focus-visible:ring-ring/50 flex w-full cursor-pointer items-center gap-2 rounded-xl border border-dashed px-3 py-2.5 text-left outline-none transition-colors focus-visible:ring-2"
        >
          <Plus className="size-4 shrink-0" aria-hidden />
          <span className="text-sm">Add task</span>
          {/* Keyboard hint is meaningless on touch-only screens, so it's hidden below `sm`. */}
          <kbd
            aria-hidden
            className="border-border bg-secondary text-muted-foreground ml-auto hidden rounded border px-1.5 py-0.5 font-mono text-[0.65rem] sm:inline-block"
          >
            N
          </kbd>
        </motion.button>
      </TooltipTrigger>
      <TooltipContent>
        New task <TooltipHotkey>N</TooltipHotkey>
      </TooltipContent>
    </Tooltip>
  )
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <span className="whitespace-nowrap">
      <span className="text-foreground font-semibold tabular-nums">{value}</span> {label}
    </span>
  )
}

function SummaryFooter({ counts }: { counts: Record<FilterType, number> }) {
  return (
    <div className="border-border/60 mt-auto border-t pt-2.5">
      <p className="text-muted-foreground flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[0.72rem]">
        <Stat value={counts.active} label={FILTER_LABELS.active.toLowerCase()} />
        <span aria-hidden className="opacity-50">
          ·
        </span>
        <Stat value={counts.done} label={FILTER_LABELS.done.toLowerCase()} />
        <span aria-hidden className="opacity-50">
          ·
        </span>
        <Stat value={counts.archived} label={FILTER_LABELS.archived.toLowerCase()} />
      </p>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/*  TaskManager                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Orchestration only: local view state (filter / add form / edit target),
 * store wiring, and layout. Row rendering, forms and list derivation live in
 * the sibling task components and `../../hooks/useTaskFilters`.
 */
export function TaskManager() {
  const [showAdd, setShowAdd] = useState(false)
  const [filter, setFilter] = useState<FilterType>(DEFAULT_FILTER)
  // Keep only the id: the sheet always gets the latest task from the store,
  // and it closes by itself if the task is deleted while it is open.
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null)

  // Narrow selectors — TaskManager must NOT re-render on timer ticks or
  // notification changes. Only subscribes to data it actually renders.
  const tasks = useStore((s) => s.tasks)
  const activeTaskId = useStore((s) => s.activeTaskId)
  const pomodoroDuration = useStore((s) => s.settings.pomodoroDuration)
  const {
    addTask,
    updateTask,
    deleteTask,
    requestSetActiveTask,
    moveTask,
    archiveTask,
    commitReorder,
  } = useStore(
    useShallow((s) => ({
      addTask: s.addTask,
      updateTask: s.updateTask,
      deleteTask: s.deleteTask,
      requestSetActiveTask: s.requestSetActiveTask,
      moveTask: s.moveTask,
      archiveTask: s.archiveTask,
      commitReorder: s.commitReorder,
    })),
  )

  useEffect(() => {
    const open = () => {
      playUiSound('click')
      setShowAdd(true)
    }
    document.addEventListener(OPEN_ADD_TASK_EVENT, open)
    return () => document.removeEventListener(OPEN_ADD_TASK_EVENT, open)
  }, [])

  const { counts, filteredTasks } = useTaskFilters(tasks, filter, activeTaskId)

  const editingTask = useMemo(
    () => (editingTaskId ? (tasks.find((t) => t.id === editingTaskId) ?? null) : null),
    [tasks, editingTaskId],
  )

  // Stable callbacks so memoized rows don't re-render when unrelated tasks change.
  const handleToggleComplete = useCallback(
    (task: Task) => {
      const next = task.status === 'completed' ? 'pending' : 'completed'
      updateTask(task.id, { status: next, ...timestampsForStatus(task.status, next) })
    },
    [updateTask],
  )

  const handleRestore = useCallback(
    (id: string) => updateTask(id, { status: 'pending', archivedAt: undefined }),
    [updateTask],
  )

  const handleEdit = useCallback((task: Task) => setEditingTaskId(task.id), [])
  const handleCloseEdit = useCallback(() => setEditingTaskId(null), [])
  const handleOpenAdd = useCallback(() => {
    playUiSound('click')
    setShowAdd(true)
  }, [])
  const handleCancelAdd = useCallback(() => setShowAdd(false), [])

  const handleAdd = useCallback(
    (
      title: string,
      priority: Task['priority'],
      estimated: number,
      description?: string,
      category?: Task['category'],
    ) => {
      addTask({ title, priority, estimatedPomodoros: estimated, description, category })
      setShowAdd(false)
    },
    [addTask],
  )

  // Drag-to-reorder is enabled in "Active" and "All".
  // NOTE: in "All" the list is grouped (Focus / Active / Done / Archived), so
  // reordering there must stay within a group — see `onCommitReorder`.
  const canReorder = filter === 'active' || filter === 'all'

  useRenderCounter('TaskManager', `filter=${filter}, n=${filteredTasks.length}`)

  return (
    <div className="flex h-full min-w-0 flex-col gap-3">
      {/* Header */}
      <header className="flex min-w-0 items-center justify-between gap-2">
        <h3 className="text-foreground shrink-0 text-[0.9375rem] font-semibold">Tasks</h3>
        <FilterTabs value={filter} counts={counts} onChange={setFilter} />
      </header>

      {/* Add task */}
      <AnimatePresence>
        {showAdd ? (
          <AddTaskForm
            pomodoroDuration={pomodoroDuration}
            onAdd={handleAdd}
            onCancel={handleCancelAdd}
          />
        ) : (
          <AddTaskButton onClick={handleOpenAdd} />
        )}
      </AnimatePresence>

      {/* Task list */}
      <TaskList
        tasks={filteredTasks}
        filter={filter}
        activeTaskId={activeTaskId}
        canReorder={canReorder}
        onSetActive={requestSetActiveTask}
        onToggleComplete={handleToggleComplete}
        onDelete={deleteTask}
        onEdit={handleEdit}
        onArchive={archiveTask}
        onRestore={handleRestore}
        onMove={moveTask}
        onCommitReorder={commitReorder}
      />

      <SummaryFooter counts={counts} />

      {/* Edit sheet */}
      {editingTask && <EditTaskSheet task={editingTask} onClose={handleCloseEdit} />}
    </div>
  )
}
