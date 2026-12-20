import { useShallow } from 'zustand/react/shallow'
import { useTooltipsEnabled } from './ui/tooltip'
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { Clock, Timer, Coffee, Moon, History, Inbox } from 'lucide-react'
import { useStore } from '../stores/useStore'
import { ScrollArea } from './ui/scroll-area'
import { Tabs, TabsList, TabsTrigger } from './ui/tabs'
import { motion, useReducedMotion } from 'motion/react'
import { playUiSound } from '../lib/sounds'

type Filter = 'today' | 'yesterday' | 'week'

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'week', label: 'Week' },
]

const MODE_LABELS = { pomodoro: 'Focus', shortBreak: 'Short Break', longBreak: 'Long Break' }
const MODE_ICONS = { pomodoro: Timer, shortBreak: Coffee, longBreak: Moon }
// Text + background per mode (with light-mode friendly text colors).
const MODE_COLORS = {
  pomodoro: { text: 'text-primary', bg: 'bg-primary/10' },
  shortBreak: { text: 'text-green-600 dark:text-green-400', bg: 'bg-green-500/10' },
  longBreak: { text: 'text-purple-600 dark:text-purple-400', bg: 'bg-purple-500/10' },
}
const MODE_DESCRIPTIONS = {
  pomodoro: 'A completed focus session.',
  shortBreak: 'A short break between focus sessions.',
  longBreak: 'A long break after a set of focus sessions.',
}
const EMPTY_STATES: Record<Filter, { title: string; hint: string }> = {
  today: { title: 'No sessions today yet', hint: 'Start a focus session to see it here' },
  yesterday: { title: 'No sessions yesterday', hint: 'Nothing was completed yesterday' },
  week: {
    title: 'No sessions in the last 7 days',
    hint: 'Complete a focus session to start your history',
  },
}

function formatSessionTime(iso: string) {
  return new Date(iso).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
}

function isToday(iso: string) {
  return new Date(iso).toDateString() === new Date().toDateString()
}

function isYesterday(iso: string) {
  const d = new Date()
  d.setDate(d.getDate() - 1)
  return new Date(iso).toDateString() === d.toDateString()
}

function isThisWeek(iso: string) {
  const d = new Date(iso)
  const now = new Date()
  const weekAgo = new Date(now)
  weekAgo.setDate(now.getDate() - 7)
  return d >= weekAgo
}

function formatDayLabel(iso: string) {
  if (isToday(iso)) return 'Today'
  if (isYesterday(iso)) return 'Yesterday'
  return new Date(iso).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}

// Max characters of the task title shown in the tooltip (single line, then "…").
const TIP_TITLE_MAX = 28

function truncateText(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

// "25 min" / "1h" / "1h 25m"
function formatMinutes(total: number) {
  const mins = Math.max(0, Math.round(total))
  if (mins < 60) return `${mins} min`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

export function SessionHistory() {
  const [filter, setFilter] = useState<Filter>('today')
  const { sessionHistory } = useStore(
    useShallow((s) => ({
      sessionHistory: s.sessionHistory,
    })),
  )
  type Session = (typeof sessionHistory)[number]
  const reduceMotion = useReducedMotion()

  // Newest first, then split into day groups (used for headers in the Week view).
  const filtered = sessionHistory
    .filter((s) => {
      if (filter === 'today') return isToday(s.completedAt)
      if (filter === 'yesterday') return isYesterday(s.completedAt)
      return isThisWeek(s.completedAt)
    })
    .sort((a, b) => new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime())

  const groups: { key: string; label: string; items: { item: Session; index: number }[] }[] = []
  filtered.forEach((item, index) => {
    const key = new Date(item.completedAt).toDateString()
    const last = groups[groups.length - 1]
    if (last && last.key === key) last.items.push({ item, index })
    else groups.push({ key, label: formatDayLabel(item.completedAt), items: [{ item, index }] })
  })

  const focusOf = (list: Session[]) => list.filter((s) => s.mode === 'pomodoro')

  // Single shared tooltip that follows the cursor (portal + position:fixed,
  // clamped to the viewport). Position is written straight to the DOM so mouse
  // moves never re-render the list.
  const tooltipsEnabled = useTooltipsEnabled()
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  )
  const [hovered, setHovered] = useState(false)
  const [tipItem, setTipItem] = useState<Session | null>(null)
  const lastPos = useRef({ x: 0, y: 0 })
  const tipRef = useRef<HTMLDivElement>(null)

  const placeTip = () => {
    const el = tipRef.current
    if (!el) return
    // Distance between the cursor and the tooltip.
    const gap = 6
    const pad = 12
    const { x: cx, y: cy } = lastPos.current
    // Calibrate against where the element really sits: reset the transform, then
    // measure. This cancels any offset or zoom (CSS zoom, transformed ancestors,
    // browser scaling) that would otherwise push the tooltip away from the pointer.
    el.style.transform = 'translate(0px, 0px)'
    const rect = el.getBoundingClientRect()
    const k = el.offsetWidth ? rect.width / el.offsetWidth : 1
    const w = rect.width
    const h = rect.height
    let x = cx + gap
    let y = cy + gap
    if (x + w + pad > window.innerWidth) x = cx - w - gap
    if (y + h + pad > window.innerHeight) y = cy - h - gap
    x = Math.max(pad, x)
    y = Math.max(pad, y)
    el.style.transform = `translate(${(x - rect.left) / k}px, ${(y - rect.top) / k}px)`
  }
  const trackMouse = (e: ReactMouseEvent) => {
    lastPos.current = { x: e.clientX, y: e.clientY }
    placeTip()
  }
  useLayoutEffect(placeTip, [hovered, tipItem, mounted])

  // Real data for the hovered session, derived from the stored history.
  let tip: {
    Icon: (typeof MODE_ICONS)[Session['mode']]
    color: { text: string; bg: string }
    title: string
    description: string
    range: { from: string; to: string; duration: string }
    details: [string, string][]
  } | null = null
  if (tipItem) {
    const end = new Date(tipItem.completedAt)
    const start = new Date(end.getTime() - tipItem.duration * 60_000)
    const sameDay = sessionHistory.filter(
      (s) => new Date(s.completedAt).toDateString() === end.toDateString(),
    )
    const details: [string, string][] = [['Date', formatDayLabel(tipItem.completedAt)]]
    if (tipItem.mode === 'pomodoro') {
      const focus = focusOf(sameDay).sort(
        (a, b) => new Date(a.completedAt).getTime() - new Date(b.completedAt).getTime(),
      )
      const index = focus.findIndex((s) => s.id === tipItem.id)
      if (index >= 0) details.push(['Session of day', `#${index + 1} of ${focus.length}`])
      details.push(['Day focus total', formatMinutes(focus.reduce((s, x) => s + x.duration, 0))])
    }
    tip = {
      Icon: MODE_ICONS[tipItem.mode],
      color: MODE_COLORS[tipItem.mode],
      title: tipItem.taskTitle ?? MODE_LABELS[tipItem.mode],
      description: tipItem.taskTitle
        ? `${MODE_LABELS[tipItem.mode]} session on this task.`
        : MODE_DESCRIPTIONS[tipItem.mode],
      range: {
        from: formatSessionTime(start.toISOString()),
        to: formatSessionTime(tipItem.completedAt),
        duration: formatMinutes(tipItem.duration),
      },
      details,
    }
  }

  return (
    // @container: sizes below follow the card's own width, not the viewport.
    <div className="@container flex min-w-0 flex-col gap-3">
      {/* Narrow card: title on top (cut with "…" if needed) and the three filters
          on their own row, equal thirds, so nothing can leave the card. From
          19rem up they sit on one row, title left / filters right. */}
      <div className="flex flex-col gap-2 @[19rem]:flex-row @[19rem]:items-center @[19rem]:justify-between @[19rem]:gap-3">
        <div className="flex min-w-0 items-center gap-2 @[19rem]:flex-1">
          <History className="h-4 w-4 shrink-0 text-primary" />
          <h3
            className="min-w-0 truncate text-foreground"
            style={{ fontWeight: 600, fontSize: '0.9375rem' }}
          >
            Session History
          </h3>
        </div>

        {/* Same tab style as AnalyticsPanel: three equal tabs, full width on narrow cards,
            compact on the title row when there is room. */}
        <Tabs
          value={filter}
          onValueChange={(v) => {
            if (v === filter) return
            setFilter(v as Filter)
            playUiSound('click')
          }}
          className="w-full min-w-0 @[19rem]:w-auto @[19rem]:shrink-0"
        >
          <TabsList className="grid h-8 w-full grid-cols-3 bg-secondary @[19rem]:w-auto">
            {FILTERS.map(({ value, label }) => (
              <TabsTrigger
                key={value}
                value={value}
                className="min-w-0 px-2 text-[0.6875rem] @[19rem]:px-3 @[19rem]:text-xs"
              >
                <span className="min-w-0 truncate">{label}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      <ScrollArea className="h-52">
        {filtered.length === 0 ? (
          <div className="flex h-52 flex-col items-center justify-center gap-2 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-secondary">
              <Inbox className="h-5 w-5 text-muted-foreground" />
            </div>
            <p className="text-muted-foreground" style={{ fontSize: '0.875rem' }}>
              {EMPTY_STATES[filter].title}
            </p>
            <p className="text-muted-foreground" style={{ fontSize: '0.75rem' }}>
              {EMPTY_STATES[filter].hint}
            </p>
          </div>
        ) : (
          <div className="relative space-y-1 pr-3">
            {/* Timeline line */}
            <div className="absolute left-4.25 top-3 bottom-3 w-px bg-border" />

            {groups.map((group) => {
              const dayFocus = focusOf(group.items.map((g) => g.item))
              return (
                <div key={group.key} className="space-y-1">
                  {/* Day header (Week view only; single-day views don't need it) */}
                  {filter === 'week' && (
                    <div className="flex min-w-0 items-center justify-between gap-2 pl-11 pt-1.5">
                      <span
                        className="min-w-0 truncate text-foreground"
                        style={{ fontSize: '0.75rem', fontWeight: 600 }}
                      >
                        {group.label}
                      </span>
                      <span
                        className="shrink-0 whitespace-nowrap tabular-nums text-muted-foreground"
                        style={{ fontSize: '0.7rem' }}
                      >
                        {dayFocus.length} focus ·{' '}
                        {formatMinutes(dayFocus.reduce((s, x) => s + x.duration, 0))}
                      </span>
                    </div>
                  )}

                  {group.items.map(({ item, index }) => {
                    const Icon = MODE_ICONS[item.mode]
                    const color = MODE_COLORS[item.mode]
                    return (
                      // The row itself never moves: only the card lifts (same hover
                      // language as GoalsPanel), so the timeline stays aligned and the
                      // neighbours are untouched. `group/row` lets the whole row —
                      // icon included — drive the hover state.
                      <motion.div
                        key={item.id}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: reduceMotion ? 0 : Math.min(index, 10) * 0.04 }}
                        onMouseEnter={(e) => {
                          setTipItem(item)
                          setHovered(true)
                          trackMouse(e)
                        }}
                        onMouseMove={trackMouse}
                        onMouseLeave={() => setHovered(false)}
                        className="group/row flex items-start gap-3 py-1.5 pl-1"
                      >
                        <div
                          className={`relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ring-2 ring-transparent transition-[scale,box-shadow] duration-200 ease-out group-hover/row:scale-110 group-hover/row:ring-card motion-reduce:transition-none motion-reduce:group-hover/row:scale-100 ${color.bg}`}
                        >
                          <Icon aria-hidden="true" className={`h-3.5 w-3.5 ${color.text}`} />
                        </div>
                        <div
                          className={[
                            'min-w-0 flex-1 rounded-lg border border-border bg-card px-3 py-2',
                            'transition-[translate,box-shadow,border-color,background-color] duration-200 ease-out',
                            'group-hover/row:-translate-y-0.5 group-hover/row:border-primary/40 group-hover/row:bg-primary/5 group-hover/row:shadow-md',
                            'motion-reduce:transition-none motion-reduce:group-hover/row:translate-y-0',
                          ].join(' ')}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="truncate text-foreground"
                              style={{ fontSize: '0.8125rem', fontWeight: 500 }}
                            >
                              {item.taskTitle ?? MODE_LABELS[item.mode]}
                            </span>
                            <span
                              className="shrink-0 tabular-nums text-muted-foreground"
                              style={{ fontSize: '0.75rem' }}
                            >
                              {formatMinutes(item.duration)}
                            </span>
                          </div>
                          <div
                            className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground"
                            style={{ fontSize: '0.75rem' }}
                          >
                            <Clock aria-hidden="true" className="h-3 w-3 shrink-0" />
                            <span className="whitespace-nowrap">
                              {formatSessionTime(item.completedAt)}
                            </span>
                            <span
                              className={`whitespace-nowrap rounded-sm px-1 py-0.5 ${color.bg} ${color.text}`}
                            >
                              {MODE_LABELS[item.mode]}
                            </span>
                          </div>
                        </div>
                      </motion.div>
                    )
                  })}
                </div>
              )
            })}
          </div>
        )}
      </ScrollArea>

      {mounted &&
        tooltipsEnabled &&
        createPortal(
          // Outer element only handles positioning; the inner one handles the
          // fade/scale so the two transforms never fight each other.
          <div
            ref={tipRef}
            role="tooltip"
            aria-hidden={!hovered}
            className="pointer-events-none fixed left-0 top-0 z-9999 w-64 max-w-[calc(100vw-1.5rem)] [@media(hover:none)]:hidden"
          >
            <div
              className={`origin-top-left rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-md transition-[opacity,scale] duration-150 ease-out motion-reduce:transition-none ${
                hovered && tip ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
              }`}
            >
              {tip && (
                <>
                  <div className="flex items-start gap-2.5">
                    <div
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${tip.color.bg}`}
                    >
                      <tip.Icon aria-hidden="true" className={`h-3.5 w-3.5 ${tip.color.text}`} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-foreground">
                        {truncateText(tip.title, TIP_TITLE_MAX)}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                        {tip.description}
                      </p>
                    </div>
                  </div>

                  {/* Time range: start ── duration ── end */}
                  <div className="mt-2.5 flex items-center gap-2 rounded-lg bg-secondary/60 px-2.5 py-1.5 text-[11px]">
                    <span
                      className="font-semibold tabular-nums text-foreground"
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {tip.range.from}
                    </span>
                    <span className="h-px flex-1 bg-border" />
                    <span className={`shrink-0 font-medium ${tip.color.text}`}>
                      {tip.range.duration}
                    </span>
                    <span className="h-px flex-1 bg-border" />
                    <span
                      className="font-semibold tabular-nums text-foreground"
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {tip.range.to}
                    </span>
                  </div>

                  <dl className="mt-2.5 space-y-1">
                    {tip.details.map(([k, v]) => (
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
                </>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
