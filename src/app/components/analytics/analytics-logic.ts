import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { dateKey } from '../../domain/stats/stats.rules'
import { useStore } from '../../stores/useStore'

// ═════════════════════════════════════════════════════════════════════════════
// Types
// ═════════════════════════════════════════════════════════════════════════════

export type Bucket = 'xs' | 'sm' | 'md'
export type SessionsByDate = ReadonlyMap<string, number>

export interface ChartMetrics {
  /** Content height of EVERY tab, so switching tabs never changes the card height. */
  height: number
  bar: number
  tick: number
  monthInterval: number
  historyInterval: number
}

export interface WeekPoint {
  day: string
  label: string
  sessions: number
  goal: number
}

export interface MonthPoint {
  week: string
  range: string
  sessions: number
  hours: number
}

export interface HistoryPoint {
  date: string
  label: string
  sessions: number
}

export interface HeatCell {
  date: string
  sessions: number
  future: boolean
}

export interface HeatmapData {
  weeks: HeatCell[][]
  /** Column index → month label, only where a label fits. */
  marks: Map<number, string>
  total: number
  activeDays: number
  streak: number
  longest: number
  best: number
}

/** square = bars · dot = filled point · ring = hollow point (an empty day / week). */
export type LegendMarker = 'square' | 'dot' | 'ring'

export interface LegendItem {
  label: string
  /** Shorter label used on narrow cards (< 22rem). */
  short?: string
  color: string
  marker?: LegendMarker
}

export interface TipView {
  title: string
  subtitle?: string
  rows: { label: string; value: string; swatch?: string }[]
  footer?: string
}

// ═════════════════════════════════════════════════════════════════════════════
// Constants
// ═════════════════════════════════════════════════════════════════════════════

export const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
const MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const
export const TABS = ['weekly', 'monthly', 'heatmap', 'history'] as const

export const DAYS_IN_WEEK = 7
export const HISTORY_DAYS = 14
export const MONTHLY_WEEKS = 12
export const HEATMAP_WEEKS = 53
const HEATMAP_CELLS = HEATMAP_WEEKS * DAYS_IN_WEEK // 371
const HEATMAP_LOOKBACK_DAYS = 364

export const MONO_FONT: CSSProperties = { fontFamily: "'JetBrains Mono', monospace" }
export const COLOR_MUTED = 'var(--color-muted-foreground)'
export const COLOR_PRIMARY = 'var(--color-primary)'
export const COLOR_BACKGROUND = 'var(--color-background)'
export const COLOR_SECONDARY = 'var(--color-secondary)'
export const COLOR_BORDER = 'var(--color-border)'

// Session counts / hours are short numbers, so the default 60px Y axis is wasteful.
export const Y_AXIS_WIDTH = 32

// The panel adapts to ITS OWN width (not the viewport).
const BUCKET_XS_MAX_PX = 288 // 18rem
const BUCKET_SM_MAX_PX = 384 // 24rem

export const CHART: Record<Bucket, ChartMetrics> = {
  xs: { height: 130, bar: 10, tick: 10, monthInterval: 2, historyInterval: 3 },
  sm: { height: 150, bar: 16, tick: 11, monthInterval: 1, historyInterval: 1 },
  md: { height: 160, bar: 24, tick: 11, monthInterval: 0, historyInterval: 1 },
}

export const TAB_PADDING: Record<Bucket, string> = {
  xs: 'px-1 text-[0.6875rem]',
  sm: 'px-2 text-xs',
  md: 'px-3 text-xs',
}

// The `dark:` classes are required: a `dark:text-*` base color would otherwise
// override the plain `hover:` / active color in dark mode.
export const TAB_TRIGGER_CLASS =
  'h-6 min-w-0 capitalize text-muted-foreground transition-colors hover:text-foreground data-[state=active]:text-foreground dark:text-muted-foreground dark:hover:text-foreground dark:data-[state=active]:text-foreground'

// ═════════════════════════════════════════════════════════════════════════════
// Date helpers
// ═════════════════════════════════════════════════════════════════════════════

// Formatters are created once: `toLocaleDateString` builds a new formatter on every call.
const dayFormat = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
})
const monthDayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const fullDateFormat = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

export const addDays = (d: Date, n: number) => {
  const next = new Date(d)
  next.setDate(next.getDate() + n)
  return next
}

/** Monday-based weekday index (Mon = 0 … Sun = 6). */
const weekdayIndex = (d: Date) => (d.getDay() === 0 ? 6 : d.getDay() - 1)

export function formatDateKey(key: string) {
  const [y, m, d] = key.split('-').map(Number)
  return fullDateFormat.format(new Date(y, m - 1, d))
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

// ═════════════════════════════════════════════════════════════════════════════
// Hooks
// ═════════════════════════════════════════════════════════════════════════════

/** Measures the element's own width and returns a size bucket (xs / sm / md). */
export function useBucket<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [bucket, setBucket] = useState<Bucket>('md')

  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    // Primitive state: no re-render unless the bucket actually changes.
    const ro = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width
      setBucket(w === 0 ? 'md' : w < BUCKET_XS_MAX_PX ? 'xs' : w < BUCKET_SM_MAX_PX ? 'sm' : 'md')
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  return [ref, bucket] as const
}

/**
 * Returns the start of the current day and re-renders when the day changes,
 * so charts never keep showing yesterday's window after midnight.
 */
export function useToday() {
  const [today, setToday] = useState(() => startOfDay(new Date()))

  useEffect(() => {
    const msUntilTomorrow = addDays(today, 1).getTime() - Date.now()
    const id = setTimeout(() => setToday(startOfDay(new Date())), Math.max(msUntilTomorrow, 0) + 50)
    return () => clearTimeout(id)
  }, [today])

  return today
}

/** Indexes the daily history once so every chart can look up a day in O(1). */
export function useSessionsByDate(): SessionsByDate {
  const dailyHistory = useStore((s) => s.dailyHistory)
  return useMemo(() => new Map(dailyHistory.map((d) => [d.date, d.sessions])), [dailyHistory])
}

/**
 * The heatmap tab stays mounted while hidden (so its data is ready). The moment it
 * becomes visible, scroll to the most recent week.
 */
export function useScrollToEndOnReveal(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let wasHidden = true
    const ro = new ResizeObserver(() => {
      const hidden = el.clientWidth === 0
      if (wasHidden && !hidden) el.scrollLeft = el.scrollWidth
      wasHidden = hidden
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
}

// ═════════════════════════════════════════════════════════════════════════════
// Data builders (pure: easy to unit-test)
// ═════════════════════════════════════════════════════════════════════════════

export function buildWeekData(sessionsByDate: SessionsByDate, today: Date, dailyGoal: number) {
  return Array.from({ length: DAYS_IN_WEEK }, (_, i): WeekPoint => {
    const d = addDays(today, i - (DAYS_IN_WEEK - 1))
    return {
      day: DAY_LABELS[weekdayIndex(d)],
      label: dayFormat.format(d),
      sessions: sessionsByDate.get(dateKey(d)) ?? 0,
      goal: dailyGoal,
    }
  })
}

export function buildMonthlyData(
  sessionsByDate: SessionsByDate,
  today: Date,
  pomodoroMinutes: number,
) {
  return Array.from({ length: MONTHLY_WEEKS }, (_, i): MonthPoint => {
    const weekEnd = addDays(today, -(MONTHLY_WEEKS - 1 - i) * DAYS_IN_WEEK)
    const weekStart = addDays(weekEnd, -(DAYS_IN_WEEK - 1))
    let sessions = 0
    for (let k = 0; k < DAYS_IN_WEEK; k++) {
      sessions += sessionsByDate.get(dateKey(addDays(weekStart, k))) ?? 0
    }
    return {
      week: `W${i + 1}`,
      range: `${monthDayFormat.format(weekStart)} – ${monthDayFormat.format(weekEnd)}`,
      sessions,
      hours: parseFloat(((sessions * pomodoroMinutes) / 60).toFixed(1)),
    }
  })
}

export function buildHistoryData(sessionsByDate: SessionsByDate, today: Date) {
  return Array.from({ length: HISTORY_DAYS }, (_, i): HistoryPoint => {
    const d = addDays(today, i - (HISTORY_DAYS - 1))
    return {
      date: `${d.getMonth() + 1}/${d.getDate()}`,
      label: dayFormat.format(d),
      sessions: sessionsByDate.get(dateKey(d)) ?? 0,
    }
  })
}

/**
 * Labels the column where each month starts. A label is skipped when the next
 * month starts less than 3 columns later, so two labels never overlap.
 */
function buildMonthMarks(weekMonths: readonly number[]) {
  const starts: number[] = []
  weekMonths.forEach((m, i) => {
    if (i === 0 || m !== weekMonths[i - 1]) starts.push(i)
  })

  const marks = new Map<number, string>()
  starts.forEach((idx, k) => {
    const next = starts[k + 1]
    if (next !== undefined && next - idx < 3) return
    marks.set(idx, MONTH_LABELS[weekMonths[idx]])
  })
  return marks
}

/** Builds the Monday-first heatmap grid covering the past year, plus summary stats. */
export function buildHeatmap(sessionsByDate: SessionsByDate, today: Date): HeatmapData {
  const todayKey = dateKey(today)

  // Start from the Monday on or before the lookback date.
  const start = addDays(today, -HEATMAP_LOOKBACK_DAYS)
  start.setDate(start.getDate() - weekdayIndex(start))

  const weeks: HeatCell[][] = []
  const weekMonths: number[] = [] // month of each column's first day
  let week: HeatCell[] = []
  let total = 0
  let activeDays = 0
  let run = 0 // consecutive active days ending at the current iteration
  let streak = 0
  let longest = 0
  let best = 0

  for (let i = 0; i < HEATMAP_CELLS; i++) {
    const d = addDays(start, i)
    const date = dateKey(d)
    const future = date > todayKey
    const sessions = future ? 0 : (sessionsByDate.get(date) ?? 0)
    total += sessions

    if (!future) {
      if (sessions > 0) {
        activeDays++
        run++
        longest = Math.max(longest, run)
        best = Math.max(best, sessions)
      } else if (date !== todayKey) {
        // An empty today does not break the streak: the day is not over yet.
        run = 0
      }
      streak = run
    }

    if (week.length === 0) weekMonths.push(d.getMonth())
    week.push({ date, sessions, future })
    if (week.length === DAYS_IN_WEEK) {
      weeks.push(week)
      week = []
    }
  }

  return {
    weeks,
    marks: buildMonthMarks(weekMonths),
    total,
    activeDays,
    streak,
    longest,
    best,
  }
}
