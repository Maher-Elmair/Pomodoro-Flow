import { useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react'
import { useTooltipsEnabled } from '../ui/tooltip'
import { createPortal } from 'react-dom'
import { useShallow } from 'zustand/react/shallow'
import { ListOrdered } from 'lucide-react'
import { useStore } from '../../stores/useStore'
import { motion } from 'motion/react'

const PRIORITY_DOT: Record<string, string> = {
  high: 'bg-red-400',
  medium: 'bg-amber-400',
  low: 'bg-green-400',
}

const QUEUE_LABELS = ['Now', 'Next', 'Then']
const QUEUE_DESCRIPTIONS = ['Your current task', 'Up next', 'Coming after the next task']

// Tooltip task title is a single line: cut at this many characters and end with "…".
const TIP_TITLE_MAX = 32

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

export function FocusQueue() {
  const { tasks, activeTaskId, settings } = useStore(
    useShallow((s) => ({
      tasks: s.tasks,
      activeTaskId: s.activeTaskId,
      settings: s.settings,
    })),
  )

  // One tooltip per queue card, following the cursor (portal + position:fixed,
  // clamped to the viewport). Position is written straight to the DOM so mouse
  // moves never re-render the queue.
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

  const pending = tasks.filter((t) => t.status !== 'completed' && t.status !== 'archived')
  const activeIdx = pending.findIndex((t) => t.id === activeTaskId)
  const start = activeIdx >= 0 ? activeIdx : 0
  const queue = pending.slice(start, start + 3)

  if (queue.length === 0)
    return (
      <div className="min-w-0 max-w-full space-y-1.5">
        <p
          className="text-muted-foreground"
          style={{
            fontSize: '0.72rem',
            fontWeight: 600,
            textTransform: 'uppercase',
            letterSpacing: '0.05em',
          }}
        >
          Focus Queue
        </p>
        <p className="text-muted-foreground" style={{ fontSize: '0.8rem' }}>
          Add tasks to build your queue
        </p>
      </div>
    )

  // Real data for the hovered queue card.
  const tipIndex = queue.findIndex((t) => t.id === hoveredId)
  const tipTask = tipIndex >= 0 ? queue[tipIndex] : null
  const tipLeft = tipTask ? Math.max(0, tipTask.estimatedPomodoros - tipTask.completedPomodoros) : 0

  return (
    // min-w-0 + max-w-full: never let the content widen this block beyond its parent
    // (flex / grid children default to min-width:auto, which is what pushed the
    // "1/2" counter out of the card on narrow screens).
    <div className="min-w-0 max-w-full space-y-1.5">
      <p
        className="text-muted-foreground"
        style={{
          fontSize: '0.72rem',
          fontWeight: 600,
          textTransform: 'uppercase',
          letterSpacing: '0.05em',
        }}
      >
        Focus Queue
      </p>
      {/* -m-1 + p-1 gives the lift/shadow room so ancestors with overflow clipping
          don't cut it, with zero net change in layout size. */}
      <div className="-m-1 min-w-0 space-y-1 p-1">
        {queue.map((task, i) => (
          <motion.div
            key={task.id}
            initial={{ opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: i * 0.06 }}
            onMouseEnter={(e) => {
              setHoveredId(task.id)
              trackMouse(e)
            }}
            onMouseMove={trackMouse}
            onMouseLeave={() => setHoveredId(null)}
            // Same hover as the Goals cards: lift via translate (no layout shift), primary
            // border (an inset outline, so rows keep their exact height), soft tint and
            // shadow. z-10 lets the shadow float over neighbours.
            // min-w-0 max-w-full overflow-hidden: same containment as ActiveFocusPanel.
            className={[
              'relative flex min-w-0 max-w-full items-center gap-2.5 overflow-hidden rounded-lg px-3 py-2',
              'outline-1 -outline-offset-1 outline-transparent',
              'transition-[translate,box-shadow,outline-color,background-color] duration-200 ease-out',
              'hover:z-10 hover:-translate-y-0.5 hover:shadow-md hover:outline-primary/30',
              'motion-reduce:transition-none motion-reduce:hover:translate-y-0',
              i === 0
                ? 'border border-primary/20 bg-primary/8 hover:bg-primary/12'
                : 'bg-secondary/50 hover:bg-secondary/70',
            ].join(' ')}
          >
            <span
              className={`shrink-0 rounded px-1.5 py-0.5 ${i === 0 ? 'bg-primary/15 text-primary' : 'bg-secondary text-muted-foreground'}`}
              style={{ fontSize: '0.6rem', fontWeight: 700 }}
            >
              {QUEUE_LABELS[i]}
            </span>
            <div className={`h-1.5 w-1.5 shrink-0 rounded-full ${PRIORITY_DOT[task.priority]}`} />
            <p
              className={`min-w-0 flex-1 truncate ${i === 0 ? 'text-foreground' : 'text-muted-foreground'}`}
              style={{ fontSize: '0.78rem' }}
            >
              {task.title}
            </p>
            <span
              className="shrink-0 whitespace-nowrap text-muted-foreground tabular-nums"
              style={{ fontSize: '0.65rem' }}
            >
              {task.completedPomodoros}/{task.estimatedPomodoros}
            </span>
          </motion.div>
        ))}
      </div>
      {mounted &&
        tooltipsEnabled &&
        createPortal(
          <div
            ref={tipRef}
            role="tooltip"
            aria-hidden={!tipTask}
            className={`pointer-events-none fixed left-0 top-0 z-9999 w-60 max-w-[calc(100vw-1.5rem)] [@media(hover:none)]:hidden rounded-lg border border-border bg-popover px-3 py-2.5 text-popover-foreground shadow-md transition-opacity duration-150 ${
              tipTask ? 'opacity-100' : 'opacity-0'
            }`}
          >
            {tipTask && (
              <>
                <div className="flex items-center gap-1.5">
                  <ListOrdered
                    className={`h-3.5 w-3.5 shrink-0 ${tipIndex === 0 ? 'text-primary' : 'text-muted-foreground'}`}
                  />
                  <p className="min-w-0 truncate text-xs font-semibold text-foreground">
                    {truncateText(tipTask.title, TIP_TITLE_MAX)}
                  </p>
                </div>
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {QUEUE_DESCRIPTIONS[tipIndex]} · #{start + tipIndex + 1} of {pending.length}
                </p>
                <dl className="mt-2 space-y-1 border-t border-border pt-2">
                  {(
                    [
                      ['Priority', capitalize(tipTask.priority)],
                      ['Pomodoros', `${tipTask.completedPomodoros}/${tipTask.estimatedPomodoros}`],
                      ['Time left', formatMinutes(tipLeft * settings.pomodoroDuration)],
                    ] as [string, string][]
                  ).map(([k, v]) => (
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
              </>
            )}
          </div>,
          document.body,
        )}
    </div>
  )
}
