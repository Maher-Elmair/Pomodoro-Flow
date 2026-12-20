import { useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react'
import { useTooltipsEnabled } from '../ui/tooltip'
import { createPortal } from 'react-dom'
import { useShallow } from 'zustand/react/shallow'
import { Timer, Flag, Target } from 'lucide-react'
import { Badge } from '../ui/badge'
import { useStore } from '../../stores/useStore'
import { motion, AnimatePresence } from 'motion/react'

const PRIORITY_COLORS = {
  high: 'bg-red-500/10 text-red-400 border-red-500/20',
  medium: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  low: 'bg-green-500/10 text-green-400 border-green-500/20',
}

// Tooltip text is a single line: cut at this many characters and end with "…".
const TIP_TITLE_MAX = 32
const TIP_DESC_MAX = 44

function truncateText(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

// "25 min" / "1h" / "1h 25m"
function formatMinutes(total: number) {
  const mins = Math.max(0, Math.round(total))
  if (mins < 60) return `${mins} min`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

export function ActiveFocusPanel() {
  const { activeTaskId, tasks, isRunning, settings, mode } = useStore(
    useShallow((s) => ({
      activeTaskId: s.activeTaskId,
      tasks: s.tasks,
      isRunning: s.isRunning,
      settings: s.settings,
      mode: s.mode,
    })),
  )

  // One tooltip for the whole card, following the cursor (portal + position:fixed,
  // clamped to the viewport). Position is written straight to the DOM so mouse
  // moves never re-render the panel.
  const tooltipsEnabled = useTooltipsEnabled()
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  )
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const lastPos = useRef({ x: 0, y: 0 })
  const tipRef = useRef<HTMLDivElement>(null)

  const placeTip = () => {
    const el = tipRef.current
    if (!el) return
    const gap = 10
    const pad = 12
    const { x: cx, y: cy } = lastPos.current
    let x = cx + gap
    let y = cy + gap
    if (x + el.offsetWidth + pad > window.innerWidth) x = cx - el.offsetWidth - gap
    if (y + el.offsetHeight + pad > window.innerHeight) y = cy - el.offsetHeight - gap
    el.style.transform = `translate(${Math.max(pad, x)}px, ${Math.max(pad, y)}px)`
  }
  const trackMouse = (e: MouseEvent) => {
    lastPos.current = { x: e.clientX, y: e.clientY }
    placeTip()
  }
  useLayoutEffect(placeTip, [hoveredId, mounted])

  const activeTask = tasks.find(
    (t) => t.id === activeTaskId && t.status !== 'completed' && t.status !== 'archived',
  )

  if (!activeTask)
    return (
      <div className="flex items-center gap-2.5 rounded-xl border border-dashed border-border px-4 py-3 text-muted-foreground">
        <Timer className="h-4 w-4 shrink-0" />
        <span style={{ fontSize: '0.8125rem' }}>Select a task from the list to start focusing</span>
      </div>
    )

  const remaining = activeTask.estimatedPomodoros - activeTask.completedPomodoros
  const remainingMins = remaining * settings.pomodoroDuration
  const progress =
    activeTask.estimatedPomodoros > 0
      ? Math.min(100, (activeTask.completedPomodoros / activeTask.estimatedPomodoros) * 100)
      : 0

  const tipVisible = hoveredId === activeTask.id
  const tipDetails: [string, string][] = [
    ['Priority', capitalize(activeTask.priority)],
    ['Pomodoros', `${activeTask.completedPomodoros}/${activeTask.estimatedPomodoros}`],
    ['Time left', formatMinutes(Math.max(0, remaining) * settings.pomodoroDuration)],
    ['Progress', `${Math.round(progress)}%`],
  ]

  return (
    <>
      <AnimatePresence mode="wait">
        <motion.div
          key={activeTask.id}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          onMouseEnter={(e) => {
            setHoveredId(activeTask.id)
            trackMouse(e)
          }}
          onMouseMove={trackMouse}
          onMouseLeave={() => setHoveredId(null)}
          // Same hover as the Goals cards: lift via translate (no layout shift), primary
          // border, soft tint and shadow. z-10 lets the shadow float over neighbours.
          className={[
            'relative min-w-0 max-w-full overflow-hidden rounded-xl border p-3.5',
            'transition-[translate,box-shadow,border-color,background-color] duration-200 ease-out',
            'hover:z-10 hover:-translate-y-0.5 hover:shadow-md',
            'motion-reduce:transition-none motion-reduce:hover:translate-y-0',
            isRunning && mode === 'pomodoro'
              ? 'border-primary/30 bg-primary/5'
              : 'border-border bg-card hover:border-primary/30 hover:bg-secondary/50',
          ].join(' ')}
        >
          <div className="flex min-w-0 items-start gap-3">
            <div
              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${isRunning && mode === 'pomodoro' ? 'bg-primary/15' : 'bg-secondary'}`}
            >
              <Timer
                className={`h-3.5 w-3.5 ${isRunning && mode === 'pomodoro' ? 'text-primary' : 'text-muted-foreground'}`}
              />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge
                  variant="outline"
                  className={`px-1.5 py-0 text-xs border ${PRIORITY_COLORS[activeTask.priority]}`}
                >
                  <Flag className="mr-1 h-2.5 w-2.5" />
                  {activeTask.priority}
                </Badge>
              </div>
              <p
                className="mt-1.5 text-foreground truncate"
                style={{ fontSize: '0.875rem', fontWeight: 500, lineHeight: 1.4 }}
              >
                {activeTask.title}
              </p>
              {activeTask.description && (
                <p
                  className="mt-1 text-muted-foreground line-clamp-1 wrap-break-word"
                  style={{ fontSize: '0.75rem' }}
                >
                  {activeTask.description}
                </p>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span
                  className="flex items-center gap-1 whitespace-nowrap text-muted-foreground"
                  style={{ fontSize: '0.75rem' }}
                >
                  <Timer className="h-3 w-3" />
                  {activeTask.completedPomodoros}/{activeTask.estimatedPomodoros}
                </span>
                <span
                  className="whitespace-nowrap text-muted-foreground"
                  style={{ fontSize: '0.75rem' }}
                >
                  ~{remainingMins}min left
                </span>
              </div>
              {/* Mini progress */}
              <div className="mt-1 py-1">
                <div className="h-1 w-full overflow-hidden rounded-full bg-secondary">
                  <div
                    className="h-full rounded-full bg-primary transition-all"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        </motion.div>
      </AnimatePresence>
      {mounted &&
        tooltipsEnabled &&
        createPortal(
          <div
            ref={tipRef}
            role="tooltip"
            aria-hidden={!tipVisible}
            className={`pointer-events-none fixed left-0 top-0 z-9999 w-60 max-w-[calc(100vw-1.5rem)] [@media(hover:none)]:hidden rounded-lg border border-border bg-popover px-3 py-2.5 text-popover-foreground shadow-md transition-opacity duration-150 ${
              tipVisible ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <Target className="h-3.5 w-3.5 shrink-0 text-primary" />
              <p className="min-w-0 truncate text-xs font-semibold text-foreground">
                {truncateText(activeTask.title, TIP_TITLE_MAX)}
              </p>
            </div>
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {activeTask.description
                ? truncateText(activeTask.description, TIP_DESC_MAX)
                : 'Your current focus task.'}
            </p>
            <dl className="mt-2 space-y-1 border-t border-border pt-2">
              {tipDetails.map(([k, v]) => (
                <div key={k} className="flex items-baseline justify-between gap-3 text-xs">
                  <dt className="shrink-0 text-muted-foreground">{k}</dt>
                  <dd
                    className="min-w-0 truncate font-semibold tabular-nums text-foreground"
                    style={{ fontFamily: "'JetBrains Mono', monospace" }}
                  >
                    {v}
                  </dd>
                </div>
              ))}
            </dl>
          </div>,
          document.body,
        )}
    </>
  )
}
