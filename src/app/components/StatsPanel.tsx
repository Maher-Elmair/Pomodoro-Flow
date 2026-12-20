import { dateKey } from '../domain/stats/stats.rules'
import { useTooltipsEnabled } from './ui/tooltip'
import { useStreak } from '../hooks/useStreak'
import { useTodayStats } from '../hooks/useTodayStats'
import { useShallow } from 'zustand/react/shallow'
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ComponentType, MouseEvent as ReactMouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { Clock, Zap, Flame, TrendingUp, Award, Calendar } from 'lucide-react'
import { useStore } from '../stores/useStore'
import { motion } from 'motion/react'

type Day = { date: string; sessions: number }

const KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

// Parses a "YYYY-MM-DD" day key into a local Date (null if the key has another format).
function parseKey(key: string): Date | null {
  const m = KEY_RE.exec(key)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null
}

function shortDate(key: string) {
  const d = parseKey(key)
  return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : key
}

// Day with the most sessions (earliest wins a tie); null when there is none.
function bestDay<T extends Day>(days: T[]): T | null {
  let best: T | null = null
  for (const d of days) if (d.sessions > 0 && (!best || d.sessions > best.sessions)) best = d
  return best
}

// Longest run of consecutive days that have at least one session.
function longestRun(days: Day[]): number | null {
  const keys = [...new Set(days.filter((d) => d.sessions > 0).map((d) => d.date))].sort()
  let best = 0
  let run = 0
  let prev: Date | null = null
  for (const key of keys) {
    const d = parseKey(key)
    if (!d) return null
    run = prev && Math.round((d.getTime() - prev.getTime()) / 86_400_000) === 1 ? run + 1 : 1
    best = Math.max(best, run)
    prev = d
  }
  return best
}

interface Tip {
  description: string
  details: [string, string][]
  bars?: { label: string; value: number; highlight?: boolean }[]
}

function StatCard({
  icon: Icon,
  label,
  value,
  sub,
  accent = false,
  onHoverStart,
  onHoverMove,
  onHoverEnd,
}: {
  icon: ComponentType<{ className?: string }>
  label: string
  value: string
  sub?: string
  accent?: boolean
  onHoverStart?: (e: ReactMouseEvent) => void
  onHoverMove?: (e: ReactMouseEvent) => void
  onHoverEnd?: () => void
}) {
  return (
    <motion.div
      whileHover={{ y: -3, scale: 1.02 }}
      transition={{ type: 'spring', stiffness: 320, damping: 22 }}
      onMouseEnter={onHoverStart}
      onMouseMove={onHoverMove}
      onMouseLeave={onHoverEnd}
      className={`min-w-0 rounded-xl border p-3 transition-colors hover:border-primary/30 sm:p-3.5 ${accent ? 'border-primary/20 bg-primary/5' : 'border-border bg-card'}`}
    >
      <motion.div
        whileHover={{ rotate: -8, scale: 1.1 }}
        className={`inline-flex size-7 items-center justify-center rounded-lg ${accent ? 'bg-primary/15' : 'bg-secondary'}`}
      >
        <Icon className={`size-3.5 ${accent ? 'text-primary' : 'text-muted-foreground'}`} />
      </motion.div>
      <div className="mt-2.5 min-w-0 sm:mt-3">
        <p
          className={`truncate text-lg leading-[1.1] font-semibold tabular-nums sm:text-[1.375rem] ${accent ? 'text-primary' : 'text-foreground'}`}
          style={{ fontFamily: "'JetBrains Mono', monospace" }}
        >
          {value}
        </p>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">{label}</p>
        {sub && <p className="mt-0.5 truncate text-[0.7rem] text-primary/60">{sub}</p>}
      </div>
    </motion.div>
  )
}

export function StatsPanel() {
  const { totalSessions, dailyGoal, dailyHistory, settings } = useStore(
    useShallow((s) => ({
      totalSessions: s.totalSessions,
      dailyGoal: s.dailyGoal,
      dailyHistory: s.dailyHistory,
      settings: s.settings,
    })),
  )
  const streak = useStreak()
  const {
    sessions: todaySessionsCount,
    focusMinutes: todayMins,
    pct: dailyGoalPct,
  } = useTodayStats()

  const today = dateKey(new Date())
  // Single source of truth for "today": dailyHistory (same as the Today card).
  const todayDisplay = todayMins >= 60 ? `${(todayMins / 60).toFixed(1)}h` : `${todayMins}m`

  const now = new Date()
  const sessionsOn = (date: string) =>
    date === today ? todaySessionsCount : (dailyHistory.find((d) => d.date === date)?.sessions ?? 0)

  // Last 7 days, oldest -> today (real per-day sessions).
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now)
    d.setDate(d.getDate() - (6 - i))
    const key = dateKey(d)
    return {
      date: key,
      sessions: sessionsOn(key),
      day: d.toLocaleDateString('en-US', { weekday: 'short' }),
    }
  })
  const weekSessions = weekDays.reduce((s, d) => s + d.sessions, 0)
  const weekHours = ((weekSessions * settings.pomodoroDuration) / 60).toFixed(1)
  const weekBest = bestDay(weekDays)
  const weekActiveDays = weekDays.filter((d) => d.sessions > 0).length

  const monthStart = dateKey(new Date(now.getFullYear(), now.getMonth(), 1))
  const monthDays: Day[] = [
    ...dailyHistory.filter((d) => d.date >= monthStart && d.date !== today),
    ...(today >= monthStart ? [{ date: today, sessions: todaySessionsCount }] : []),
  ]
  const monthSessions = monthDays.reduce((s, d) => s + d.sessions, 0)
  const monthHours = ((monthSessions * settings.pomodoroDuration) / 60).toFixed(0)
  const monthBest = bestDay(monthDays)
  const monthActiveDays = monthDays.filter((d) => d.sessions > 0).length

  // Every day with at least one session (today taken from the live count).
  const allDays: Day[] = [
    ...dailyHistory.filter((d) => d.date !== today),
    { date: today, sessions: todaySessionsCount },
  ].filter((d) => d.sessions > 0)
  const allBest = bestDay(allDays)
  const firstDay = allDays.map((d) => d.date).sort()[0]
  const longestStreak = longestRun(allDays)

  // Productivity score: 40% consistency (active days of the last 7) + 60% volume
  // (weekly sessions vs weekly goal). Today is counted once, from the live count.
  const weeklyGoalPct = dailyGoal > 0 ? Math.min(100, (weekSessions / (dailyGoal * 7)) * 100) : 0
  const consistencyPts = (weekActiveDays / 7) * 40
  const volumePts = weeklyGoalPct * 0.6
  const score = Math.round(consistencyPts + volumePts)

  const sessionLength = `${settings.pomodoroDuration} min`

  const cards: {
    icon: ComponentType<{ className?: string }>
    label: string
    value: string
    sub: string
    accent?: boolean
    tip: Tip
  }[] = [
    {
      icon: Clock,
      label: 'Focus today',
      value: todayDisplay,
      sub: `${todaySessionsCount} sessions`,
      accent: true,
      tip: {
        description: 'Focus time you have completed so far today.',
        details: [
          ['Sessions', `${todaySessionsCount}/${dailyGoal}`],
          ['Goal progress', `${dailyGoalPct}%`],
          [
            'Avg per session',
            todaySessionsCount > 0 ? `${Math.round(todayMins / todaySessionsCount)} min` : '-',
          ],
        ],
      },
    },
    {
      icon: TrendingUp,
      label: 'This week',
      value: `${weekHours}h`,
      sub: `${weekSessions} sessions`,
      tip: {
        description: `Last 7 days. Hours estimated at ${sessionLength} per session.`,
        bars: weekDays.map((d, i) => ({
          label: d.day,
          value: d.sessions,
          highlight: i === 6,
        })),
        details: [
          ['Best day', weekBest ? `${weekBest.day} (${weekBest.sessions})` : '-'],
          ['Active days', `${weekActiveDays}/7`],
          ['Avg per day', (weekSessions / 7).toFixed(1)],
        ],
      },
    },
    {
      icon: Calendar,
      label: 'This month',
      value: `${monthHours}h`,
      sub: `${monthSessions} sessions`,
      tip: {
        description: `Since ${shortDate(monthStart)}. Hours are estimated at ${sessionLength} per session.`,
        details: [
          ['Active days', `${monthActiveDays}/${now.getDate()}`],
          ['Best day', monthBest ? `${shortDate(monthBest.date)} (${monthBest.sessions})` : '-'],
          ['Avg per day', (monthSessions / now.getDate()).toFixed(1)],
        ],
      },
    },
    {
      icon: Flame,
      label: 'Streak',
      value: `${streak}d`,
      sub: 'days in a row',
      accent: true,
      tip: {
        description: 'Consecutive days with focus sessions.',
        details: [
          ['Current', `${streak} day${streak !== 1 ? 's' : ''}`],
          ['Longest', longestStreak === null ? '-' : `${Math.max(longestStreak, streak)} days`],
          ['Active days', `${allDays.length}`],
        ],
      },
    },
    {
      icon: Zap,
      label: 'Score',
      value: `${score}`,
      sub: `${dailyGoalPct}% of goal`,
      accent: score >= 70,
      tip: {
        description: 'Out of 100 for the last 7 days: 40 from consistency and 60 from volume.',
        details: [
          ['Consistency', `${consistencyPts.toFixed(1)}/40`],
          ['Active days', `${weekActiveDays}/7`],
          ['Volume', `${volumePts.toFixed(1)}/60`],
          ['Weekly goal', `${Math.round(weeklyGoalPct)}%`],
        ],
      },
    },
    {
      icon: Award,
      label: 'All time',
      value: `${totalSessions}`,
      sub: 'total sessions',
      tip: {
        description: 'Every focus session you have completed.',
        details: [
          ['Since', firstDay ? shortDate(firstDay) : '-'],
          ['Active days', `${allDays.length}`],
          ['Best day', allBest ? `${shortDate(allBest.date)} (${allBest.sessions})` : '-'],
          [
            'Avg per active day',
            allDays.length > 0 ? (totalSessions / allDays.length).toFixed(1) : '-',
          ],
        ],
      },
    },
  ]

  // Single shared tooltip that follows the cursor (portal + position:fixed,
  // clamped to the viewport). Position is written straight to the DOM so mouse
  // moves never re-render the panel.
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

  const activeTip = cards[tipIndex] ?? cards[0]
  const ActiveIcon = activeTip.icon
  const barMax = Math.max(1, ...(activeTip.tip.bars ?? []).map((b) => b.value))

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="min-w-0 truncate text-[0.9375rem] font-semibold text-foreground">
          Performance Overview
        </h3>
        <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground">
          {new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
        </span>
      </div>

      {/* 1 column under 300px, then 2 / 3 / 6 as the screen grows */}
      <div className="grid grid-cols-1 gap-2 min-[300px]:grid-cols-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-6">
        {cards.map((card, i) => (
          <StatCard
            key={card.label}
            icon={card.icon}
            label={card.label}
            value={card.value}
            sub={card.sub}
            accent={card.accent}
            onHoverStart={(e) => {
              setTipIndex(i)
              setHovered(true)
              trackMouse(e)
            }}
            onHoverMove={trackMouse}
            onHoverEnd={() => setHovered(false)}
          />
        ))}
      </div>

      {mounted &&
        tooltipsEnabled &&
        createPortal(
          <div
            ref={tipRef}
            role="tooltip"
            aria-hidden={!hovered}
            className={`pointer-events-none fixed top-0 left-0 z-9999 max-h-[calc(100dvh-1.5rem)] w-60 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-lg border border-border bg-popover px-3 py-2.5 text-popover-foreground shadow-md transition-opacity duration-150 [@media(hover:none)]:hidden ${
              hovered ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <ActiveIcon className="size-3.5 text-primary" />
              <p className="text-xs font-semibold text-foreground">{activeTip.label}</p>
            </div>
            <p className="mt-1 text-xs leading-snug text-muted-foreground">
              {activeTip.tip.description}
            </p>

            {activeTip.tip.bars && (
              <div className="mt-2">
                {/* One thin line: each segment is a day. Zero = dim; more sessions = a stronger primary colour. */}
                <div className="flex gap-1">
                  {activeTip.tip.bars.map((b, i) => (
                    <div
                      key={`${b.label}-${i}`}
                      className="flex min-w-0 flex-1 flex-col items-center gap-1"
                    >
                      <span
                        className={`text-[11px] tabular-nums ${b.highlight ? 'text-foreground' : 'text-muted-foreground'}`}
                        style={{ fontFamily: "'JetBrains Mono', monospace" }}
                      >
                        {b.value}
                      </span>
                      <div
                        className={`h-0.5 w-full rounded-full ${b.value > 0 ? 'bg-primary' : 'bg-foreground/15'}`}
                        style={
                          b.value > 0 ? { opacity: 0.35 + 0.65 * (b.value / barMax) } : undefined
                        }
                      />
                    </div>
                  ))}
                </div>
                <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
                  <span>{activeTip.tip.bars[0].label}</span>
                  <span>Today</span>
                </div>
              </div>
            )}

            <dl className="mt-2 space-y-1 border-t border-border pt-2">
              {activeTip.tip.details.map(([k, v]) => (
                <div key={k} className="flex items-baseline justify-between gap-3 text-xs">
                  <dt className="min-w-0 truncate text-muted-foreground">{k}</dt>
                  <dd
                    className="shrink-0 font-semibold tabular-nums text-foreground"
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
