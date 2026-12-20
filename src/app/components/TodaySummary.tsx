import { dateKey } from '../domain/stats/stats.rules'
import { useTooltipsEnabled } from './ui/tooltip'
import { useStreak } from '../hooks/useStreak'
import { useTodayStats } from '../hooks/useTodayStats'
import { useShallow } from 'zustand/react/shallow'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { Clock, Target, Flame, Timer } from 'lucide-react'
import { useStore } from '../stores/useStore'
import { motion, useReducedMotion } from 'motion/react'

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

// "45m" / "1h" / "1h 59m" — no rounding up (119m used to show as "2.0h").
function formatFocusTime(totalMins: number) {
  const mins = Math.max(0, Math.round(totalMins))
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

// Local-day key of a stored timestamp. A bare "YYYY-MM-DD" is already a local
// day key; anything else (ISO/UTC) is converted to the local day before
// comparing, so tasks finished just after midnight local time are counted today.
function dayOf(value: string) {
  return ISO_DAY.test(value) ? value : dateKey(new Date(value))
}

// Current local day key; refreshes at midnight and when the tab becomes visible.
function useDayKey() {
  const [key, setKey] = useState(() => dateKey(new Date()))
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const sync = () => setKey(dateKey(new Date()))
    const schedule = () => {
      const now = new Date()
      const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      timer = setTimeout(
        () => {
          sync()
          schedule()
        },
        nextMidnight.getTime() - now.getTime() + 1000,
      )
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') sync()
    }
    schedule()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return key
}

export function TodaySummary() {
  const { dailyGoal, tasks } = useStore(
    useShallow((s) => ({
      dailyGoal: s.dailyGoal,
      tasks: s.tasks,
    })),
  )
  const streak = useStreak()
  const { sessions: todaySessions, focusMinutes: todayMins, pct: rawPct } = useTodayStats()
  const reduceMotion = useReducedMotion()

  // Single shared tooltip that follows the cursor (portal + position:fixed,
  // clamped to the viewport). Position is written straight to the DOM so mouse
  // moves never re-render the card.
  // false on the server / first render, true on the client (portal needs document).
  const tooltipsEnabled = useTooltipsEnabled()
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  )
  const [hovered, setHovered] = useState(false)
  const [tipIndex, setTipIndex] = useState(0)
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
  const trackMouse = (e: ReactMouseEvent) => {
    lastPos.current = { x: e.clientX, y: e.clientY }
    placeTip()
  }
  useLayoutEffect(placeTip, [hovered, tipIndex, mounted])

  // Read today's numbers from persisted history so they survive refresh and
  // roll over at midnight correctly (no cumulative double-counting).
  const today = useDayKey()
  // `today` changes at midnight and re-renders the card, so this stays current.
  const dateLabel = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  })
  const focusDisplay = formatFocusTime(todayMins)
  const completedToday = useMemo(
    () =>
      tasks.filter(
        (t) => t.status === 'completed' && t.completedAt && dayOf(t.completedAt) === today,
      ).length,
    [tasks, today],
  )

  // Guard against NaN/Infinity (goal = 0) and over-goal values.
  const pct = Number.isFinite(rawPct) ? Math.min(100, Math.max(0, Math.round(rawPct))) : 0
  const remaining = Math.max(0, dailyGoal - todaySessions)

  const exactMins = Math.round(todayMins)
  const stats = [
    {
      icon: Clock,
      label: 'Focus time',
      value: focusDisplay,
      color: 'text-primary',
      tip: {
        description: 'Time you spent in focus sessions today.',
        details: [
          ['Total', `${exactMins} min`],
          [
            'Avg per session',
            todaySessions > 0 ? `${Math.round(exactMins / todaySessions)} min` : '-',
          ],
        ],
      },
    },
    {
      icon: Timer,
      label: 'Sessions',
      value: `${todaySessions}/${dailyGoal}`,
      color: 'text-primary',
      tip: {
        description: 'Focus sessions finished today compared with your daily goal.',
        details: [
          ['Daily goal', `${dailyGoal}`],
          ['Remaining', remaining === 0 ? 'Goal reached' : `${remaining}`],
        ],
      },
    },
    {
      icon: Target,
      label: 'Tasks done',
      value: `${completedToday}`,
      color: 'text-emerald-600 dark:text-emerald-400',
      tip: {
        description: 'Tasks you marked as completed today.',
        details: [
          ['Completed', `${completedToday}`],
          ['Resets', 'Every day at midnight'],
        ],
      },
    },
    {
      icon: Flame,
      label: 'Streak',
      value: `${streak}d`,
      color: 'text-orange-600 dark:text-orange-400',
      tip: {
        description: 'Your current run of consecutive days.',
        details: [['Current', `${streak} day${streak !== 1 ? 's' : ''}`]],
      },
    },
  ]
  const activeTip = stats[tipIndex]

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-foreground" style={{ fontWeight: 600, fontSize: '0.9375rem' }}>
            Today
          </h3>
          <p className="text-muted-foreground" style={{ fontSize: '0.72rem' }}>
            {dateLabel}
          </p>
        </div>
        <div className="text-right">
          <span
            className={`tabular-nums ${pct >= 100 ? 'text-primary' : 'text-foreground'}`}
            style={{
              fontFamily: "'JetBrains Mono', monospace",
              fontWeight: 700,
              fontSize: '1.25rem',
            }}
          >
            {pct}%
          </span>
          <p className="text-muted-foreground" style={{ fontSize: '0.65rem' }}>
            of goal
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 min-[400px]:grid-cols-4">
        {stats.map(({ icon: Icon, label, value, color }, i) => (
          <motion.div
            key={label}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: reduceMotion ? 0 : i * 0.05 }}
            onMouseEnter={(e) => {
              setTipIndex(i)
              setHovered(true)
              trackMouse(e)
            }}
            onMouseMove={trackMouse}
            onMouseLeave={() => setHovered(false)}
            className={[
              'cursor-default select-none rounded-xl border border-border/60 bg-secondary/30 px-1.5 py-2.5 text-center sm:px-2',
              'transition-[translate,box-shadow,border-color,background-color] duration-200 ease-out',
              'hover:-translate-y-0.5 hover:border-primary/30 hover:bg-secondary/60 hover:shadow-md',
              'motion-reduce:transition-none motion-reduce:hover:translate-y-0',
            ].join(' ')}
          >
            <Icon aria-hidden="true" className={`mx-auto mb-1 h-3.5 w-3.5 ${color}`} />
            <p
              className={`text-[0.875rem] leading-[1.1] tabular-nums sm:text-[0.9375rem] ${color}`}
              style={{
                fontFamily: "'JetBrains Mono', monospace",
                fontWeight: 700,
              }}
            >
              {value}
            </p>
            <p className="mt-0.5 text-muted-foreground" style={{ fontSize: '0.62rem' }}>
              {label}
            </p>
          </motion.div>
        ))}
      </div>

      {/* Goal progress bar */}
      <div className="space-y-1">
        <div
          role="progressbar"
          aria-label="Daily session goal"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          className="h-1.5 w-full overflow-hidden rounded-full bg-secondary"
        >
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: `${pct}%` }}
            transition={{ duration: reduceMotion ? 0 : 0.9, ease: 'easeOut' }}
            className="h-full rounded-full bg-primary"
          />
        </div>
        <p className="text-muted-foreground" style={{ fontSize: '0.68rem' }}>
          {pct >= 100
            ? 'Daily goal reached'
            : `${remaining} more session${remaining !== 1 ? 's' : ''} to hit your goal`}
        </p>
      </div>

      {mounted &&
        tooltipsEnabled &&
        createPortal(
          <div
            ref={tipRef}
            role="tooltip"
            aria-hidden={!hovered}
            className={`pointer-events-none fixed left-0 top-0 z-9999 w-56 max-w-[calc(100vw-1.5rem)] [@media(hover:none)]:hidden rounded-lg border border-border bg-popover px-3 py-2.5 text-popover-foreground shadow-md transition-opacity duration-150 ${
              hovered ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <activeTip.icon aria-hidden="true" className={`h-3.5 w-3.5 ${activeTip.color}`} />
              <p className="text-xs font-semibold text-foreground">{activeTip.label}</p>
            </div>
            <p className="mt-1 text-xs leading-snug text-muted-foreground">
              {activeTip.tip.description}
            </p>
            <dl className="mt-2 space-y-1 border-t border-border pt-2">
              {activeTip.tip.details.map(([k, v]) => (
                <div key={k} className="flex items-baseline justify-between gap-3 text-xs">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd
                    className="font-semibold tabular-nums text-foreground"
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
    </div>
  )
}
