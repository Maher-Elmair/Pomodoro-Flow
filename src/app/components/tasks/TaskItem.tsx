import {
  createContext,
  memo,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  Trash2,
  Edit3,
  Check,
  Circle,
  Timer,
  Flag,
  GripVertical,
  CheckCircle2,
  Archive,
  MoreHorizontal,
  RotateCcw,
} from 'lucide-react'
import { Badge } from '../ui/badge'
import { playUiSound } from '../../lib/sounds'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { type Task } from '../../stores/useStore'
import { PRIORITY_STYLES, CATEGORY_META, truncateText } from './taskUi'
import { CategoryIcon } from './CategoryLabel'

/* -------------------------------------------------------------------------- */
/*  Limits                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Tooltip limits. A tooltip is a hint, not a reader: text longer than the
 * character limit is cut, and the line-clamp is a second safety net so the
 * tooltip can never grow taller than a few lines on any screen.
 */
const TOOLTIP_LIMITS = {
  title: { chars: 160, lineClamp: 'line-clamp-3' },
  description: { chars: 240, lineClamp: 'line-clamp-5' },
} as const

// Below this width the grip icon is hidden and the whole card is the drag area.
const TINY_SCREEN_QUERY = '(max-width: 359px)'
// Touch devices have no hover, so tooltips are skipped there (they only get in the way).
const NO_HOVER_QUERY = '(hover: none)'

/* -------------------------------------------------------------------------- */
/*  Shared classes                                                            */
/* -------------------------------------------------------------------------- */

// Hover-only on desktop; always visible on touch devices and for keyboard focus.
const revealClass =
  'opacity-100 transition-opacity focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100'

const iconBtnClass =
  'text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 shrink-0 rounded-md outline-none focus-visible:ring-2'

const badgeBase = 'max-w-full min-w-0 shrink border px-1.5 py-0 text-xs'

/* -------------------------------------------------------------------------- */
/*  Media queries (one shared listener per query, however many cards exist)   */
/* -------------------------------------------------------------------------- */

interface MediaStore {
  subscribe: (onChange: () => void) => () => void
  getSnapshot: () => boolean
}

const mediaStores = new Map<string, MediaStore>()

function getMediaStore(query: string): MediaStore {
  let store = mediaStores.get(query)
  if (store) return store

  const listeners = new Set<() => void>()
  let mq: MediaQueryList | null = null
  const notify = () => listeners.forEach((l) => l())

  store = {
    subscribe(onChange) {
      if (!mq) {
        mq = window.matchMedia(query)
        mq.addEventListener('change', notify)
      }
      listeners.add(onChange)
      return () => {
        listeners.delete(onChange)
        if (listeners.size === 0 && mq) {
          mq.removeEventListener('change', notify)
          mq = null
        }
      }
    },
    getSnapshot: () => window.matchMedia(query).matches,
  }
  mediaStores.set(query, store)
  return store
}

function useMediaQuery(query: string, serverValue = false) {
  const store = getMediaStore(query)
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => serverValue)
}

/* -------------------------------------------------------------------------- */
/*  Tooltip helpers                                                           */
/*  (needs a <TooltipProvider> above the list, see TaskList)                  */
/* -------------------------------------------------------------------------- */

// True while the card's menu is open or the card is being dragged:
// tooltips stay closed so they never sit on top of the menu or the dragged card.
const TipsPausedContext = createContext(false)

/** One wrapper so every tooltip in this file looks and behaves the same. */
function Tip({
  label,
  children,
  side = 'top',
  align = 'center',
  className = '',
}: {
  label: ReactNode
  children: ReactElement
  side?: 'top' | 'bottom' | 'left' | 'right'
  align?: 'start' | 'center' | 'end'
  className?: string
}) {
  const paused = useContext(TipsPausedContext)
  const noHover = useMediaQuery(NO_HOVER_QUERY)
  const [open, setOpen] = useState(false)

  if (noHover) return children

  return (
    <Tooltip open={open && !paused} onOpenChange={setOpen}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        side={side}
        align={align}
        sideOffset={6}
        collisionPadding={12}
        // Never wider than the viewport, never wider than 20rem.
        className={`max-w-[min(20rem,calc(100vw-1.5rem))] ${className}`}
      >
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/** Compact rich tooltip body: small heading and clamped text. */
function TipBody({
  heading,
  text,
  limit,
}: {
  heading: string
  text: string
  limit: { chars: number; lineClamp: string }
}) {
  const wasClipped = Array.from(text).length > limit.chars
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11px] font-medium opacity-70">{heading}</span>
      <p
        className={`text-xs leading-relaxed wrap-break-word whitespace-pre-line ${limit.lineClamp}`}
      >
        {truncateText(text, limit.chars)}
      </p>
      {wasClipped && (
        <span className="text-[11px] opacity-60">Showing the first {limit.chars} characters</span>
      )}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/*  Small presentational pieces                                               */
/* -------------------------------------------------------------------------- */

function PomodoroProgress({ done, total }: { done: number; total: number }) {
  const remaining = Math.max(total - done, 0)
  const summary = `${done} of ${total} pomodoros completed`

  return (
    <Tip
      label={
        <span className="text-xs">
          {summary}
          <span className="block text-[11px] opacity-70">
            {remaining === 0 ? 'Estimate reached' : `${remaining} left to reach the estimate`}
          </span>
        </span>
      }
    >
      <span
        role="img"
        aria-label={summary}
        className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums"
      >
        <Timer className="size-3" aria-hidden />
        {done}/{total}
      </span>
    </Tip>
  )
}

function StatusIcon({
  isArchived,
  isCompleted,
  isActive,
}: {
  isArchived: boolean
  isCompleted: boolean
  isActive: boolean
}) {
  if (isArchived) return <Archive className="text-muted-foreground size-4" />
  if (isCompleted) return <CheckCircle2 className="text-primary size-4" />
  return (
    <Circle
      className={`hover:text-primary size-4 transition-colors ${
        isActive ? 'text-primary/60' : 'text-muted-foreground'
      }`}
    />
  )
}

interface TaskMenuProps {
  task: Task
  isCompleted: boolean
  isArchived: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onToggleComplete: (task: Task) => void
  onDelete: (id: string) => void
  onEdit: (task: Task) => void
  onArchive: (id: string) => void
  onRestore: (id: string) => void
}

function TaskMenu({
  task,
  isCompleted,
  isArchived,
  open,
  onOpenChange,
  onToggleComplete,
  onDelete,
  onEdit,
  onArchive,
  onRestore,
}: TaskMenuProps) {
  const destructive = 'text-destructive focus:text-destructive'

  // When an item opens another modal (the edit sheet), the dropdown must not
  // give focus back to its trigger on close: that would pull focus out of the
  // modal and make the browser warn about aria-hidden on a focused element.
  const skipFocusRestore = useRef(false)

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(o) => {
        if (o) playUiSound('tabSwitch')
        onOpenChange(o)
      }}
    >
      <Tip label="Task actions">
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Task actions"
            className={`${iconBtnClass} ${revealClass} hover:bg-accent data-[state=open]:bg-accent -mt-1 -mr-1 p-2 data-[state=open]:opacity-100 sm:-mt-0.5 sm:p-1.5`}
            onClick={(e) => e.stopPropagation()}
          >
            <MoreHorizontal className="size-4" />
          </button>
        </DropdownMenuTrigger>
      </Tip>

      {/* The menu is portaled, but React events still bubble to the card: stop them once here. */}
      <DropdownMenuContent
        align="end"
        collisionPadding={12}
        className="w-48 max-w-[calc(100vw-1.5rem)]"
        onClick={(e) => e.stopPropagation()}
        onCloseAutoFocus={(e) => {
          if (skipFocusRestore.current) {
            e.preventDefault()
            skipFocusRestore.current = false
          }
        }}
      >
        {isArchived ? (
          <>
            <DropdownMenuItem
              onClick={() => {
                playUiSound('tabSwitch')
                onRestore(task.id)
              }}
            >
              <RotateCcw className="mr-2 size-3.5" />
              Restore task
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => {
                playUiSound('reset')
                onDelete(task.id)
              }}
              className={destructive}
            >
              <Trash2 className="mr-2 size-3.5" />
              Delete permanently
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuItem
              onSelect={() => {
                playUiSound('tabSwitch')
                skipFocusRestore.current = true
                onEdit(task)
              }}
            >
              <Edit3 className="mr-2 size-3.5" />
              Edit task
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                playUiSound('tabSwitch')
                onToggleComplete(task)
              }}
            >
              <Check className="mr-2 size-3.5" />
              {isCompleted ? 'Mark pending' : 'Mark complete'}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                playUiSound('tabSwitch')
                onArchive(task.id)
              }}
            >
              <Archive className="mr-2 size-3.5" />
              Archive
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => {
                playUiSound('reset')
                onDelete(task.id)
              }}
              className={destructive}
            >
              <Trash2 className="mr-2 size-3.5" />
              Delete
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/* -------------------------------------------------------------------------- */
/*  TaskItem                                                                  */
/* -------------------------------------------------------------------------- */

export interface TaskItemProps {
  task: Task
  isActive: boolean
  isDraggable: boolean
  onSetActive: (id: string) => void
  onToggleComplete: (task: Task) => void
  onDelete: (id: string) => void
  onEdit: (task: Task) => void
  onArchive: (id: string) => void
  onRestore: (id: string) => void
}

function TaskItemImpl({
  task,
  isActive,
  isDraggable,
  onSetActive,
  onToggleComplete,
  onDelete,
  onEdit,
  onArchive,
  onRestore,
}: TaskItemProps) {
  const isCompleted = task.status === 'completed'
  const isArchived = task.status === 'archived'
  const isInactive = isCompleted || isArchived
  const showActive = isActive && !isInactive
  const styles = PRIORITY_STYLES[task.priority]
  const categoryMeta = task.category ? CATEGORY_META[task.category] : null

  const toggleLabel = isArchived
    ? 'Archived task'
    : isCompleted
      ? 'Mark as pending'
      : 'Mark as complete'

  const isTiny = useMediaQuery(TINY_SCREEN_QUERY)
  const [menuOpen, setMenuOpen] = useState(false)

  // dnd-kit tracks the temporary order internally while dragging and only
  // moves rows with GPU transforms — the store is updated once, on drop.
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id, disabled: !isDraggable })

  const canDrag = isDraggable && !isInactive
  // Tiny screens: no handle icon, the whole card is the drag activator instead.
  const showHandle = canDrag && !isTiny
  const dragFromCard = canDrag && isTiny

  const handleClick = useCallback(() => {
    if (isDragging) return
    if (isInactive) return
    playUiSound('tabSwitch')
    onSetActive(task.id)
  }, [isDragging, isInactive, onSetActive, task.id])

  // Keyboard activation for the card itself (ignore keys coming from inner controls).
  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        handleClick()
      }
    },
    [handleClick],
  )

  const handleToggle = useCallback(
    (e: MouseEvent) => {
      e.stopPropagation()
      if (isDragging) return
      playUiSound('tabSwitch')
      onToggleComplete(task)
    },
    [isDragging, onToggleComplete, task],
  )

  const cardStyle = useMemo(
    () => ({
      transform: CSS.Transform.toString(transform),
      transition,
      zIndex: isDragging ? 30 : undefined,
      position: 'relative' as const,
      opacity: isDragging ? 0.85 : 1,
    }),
    [transform, transition, isDragging],
  )

  const cardState = isInactive
    ? 'border-border bg-card opacity-55'
    : isDragging
      ? 'border-primary/40 bg-card shadow-lg'
      : showActive
        ? 'border-primary/30 bg-primary/5 ring-1 ring-primary/15'
        : 'border-border bg-card hover:border-primary/30 hover:bg-secondary/40 cursor-pointer hover:shadow-md'

  return (
    <TipsPausedContext.Provider value={menuOpen || isDragging}>
      <div
        ref={setNodeRef}
        style={cardStyle}
        {...attributes}
        {...(dragFromCard ? listeners : {})}
        aria-current={showActive ? 'true' : undefined}
        className={`group focus-visible:ring-ring/50 relative w-full max-w-full min-w-0 rounded-xl border outline-none transition-colors focus-visible:ring-[3px] ${cardState}`}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
      >
        {showActive && (
          <div
            aria-hidden
            className="bg-primary absolute top-3 bottom-3 left-0 w-0.5 rounded-full"
          />
        )}

        <div className="flex items-start gap-2 p-2.5 pl-3 sm:gap-2.5 sm:p-3 sm:pl-3.5 lg:p-3.5 lg:pl-4">
          {/* Drag handle (hidden on tiny screens, where the whole card drags) */}
          {showHandle && (
            <Tip label="Drag to reorder">
              <button
                type="button"
                ref={setActivatorNodeRef}
                {...listeners}
                aria-label="Drag to reorder"
                className={`${iconBtnClass} ${revealClass} mt-0.5 cursor-grab touch-none active:cursor-grabbing`}
                onClick={(e) => e.stopPropagation()}
              >
                <GripVertical className="size-4" />
              </button>
            </Tip>
          )}

          {/* Checkbox (extra padding gives touch screens a larger hit area) */}
          <Tip label={toggleLabel}>
            <button
              type="button"
              onClick={handleToggle}
              aria-label={toggleLabel}
              className={`${iconBtnClass} -m-1 rounded-full p-1 transition-colors`}
            >
              <StatusIcon isArchived={isArchived} isCompleted={isCompleted} isActive={isActive} />
            </button>
          </Tip>

          {/* Content */}
          <div className="min-w-0 flex-1">
            <Tip
              side="bottom"
              align="start"
              label={<TipBody heading="Title" text={task.title} limit={TOOLTIP_LIMITS.title} />}
            >
              <p
                className={`w-fit max-w-full truncate text-sm leading-snug font-medium ${
                  isInactive ? 'text-muted-foreground line-through' : 'text-foreground'
                }`}
              >
                {task.title}
              </p>
            </Tip>

            {task.description && !isInactive && (
              <Tip
                side="bottom"
                align="start"
                label={
                  <TipBody
                    heading="Description"
                    text={task.description}
                    limit={TOOLTIP_LIMITS.description}
                  />
                }
              >
                <p className="text-muted-foreground mt-0.5 w-fit max-w-full truncate text-xs">
                  {task.description}
                </p>
              </Tip>
            )}

            <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 sm:mt-2">
              <Tip label={`${task.priority} priority`} className="capitalize">
                <Badge variant="outline" className={`${badgeBase} capitalize ${styles.badge}`}>
                  <Flag className="mr-1 size-2.5 shrink-0" />
                  <span className="truncate">{task.priority}</span>
                </Badge>
              </Tip>

              {categoryMeta && task.category && (
                <Tip label={`Category: ${categoryMeta.label}`}>
                  <Badge variant="outline" className={`${badgeBase} ${categoryMeta.badge}`}>
                    <CategoryIcon category={task.category} className="mr-1 size-3 shrink-0" />
                    <span className="truncate">{categoryMeta.label}</span>
                  </Badge>
                </Tip>
              )}

              <PomodoroProgress done={task.completedPomodoros} total={task.estimatedPomodoros} />

              {showActive && (
                <Badge className="bg-primary/15 text-primary border-primary/20 shrink-0 border px-1.5 py-0 text-xs">
                  Active
                </Badge>
              )}
            </div>
          </div>

          {/* Actions */}
          <TaskMenu
            task={task}
            isCompleted={isCompleted}
            isArchived={isArchived}
            open={menuOpen}
            onOpenChange={setMenuOpen}
            onToggleComplete={onToggleComplete}
            onDelete={onDelete}
            onEdit={onEdit}
            onArchive={onArchive}
            onRestore={onRestore}
          />
        </div>
      </div>
    </TipsPausedContext.Provider>
  )
}

export const TaskItem = memo(TaskItemImpl)
