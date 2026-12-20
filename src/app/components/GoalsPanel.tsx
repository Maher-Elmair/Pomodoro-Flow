import { dateKey } from '../domain/stats/stats.rules'
import { useTooltipsEnabled } from './ui/tooltip'
import { useShallow } from 'zustand/react/shallow'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ComponentType, MouseEvent as ReactMouseEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  Target,
  Edit3,
  Check,
  X,
  Minus,
  Plus,
  Clock,
  CalendarDays,
  Calendar,
  Keyboard,
} from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { Input } from './ui/input'
import { useStore } from '../stores/useStore'
import { playUiSound } from '../lib/sounds'

/* -------------------------------------------------------------------------- */
/*  Constants & helpers                                                       */
/* -------------------------------------------------------------------------- */

const MIN_TARGET = 1
const MAX_TARGET = 999
const SAVED_FLASH_MS = 1600
const HOLD_DELAY_MS = 400
const HOLD_INTERVAL_MS = 60

const RING_SIZE = 44
const RING_CENTER = RING_SIZE / 2
const RING_RADIUS = 18
const RING_STROKE = 3.5
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

const MONO_STYLE = { fontFamily: "'JetBrains Mono', monospace" } as const

type Day = { date: string; sessions: number }
type WeekDay = Day & { day: string }
type IconType = ComponentType<{ className?: string }>

/**
 * Which part of a card the cursor is over → decides the tooltip.
 * `card` shows the full stats; every other zone is one small control with a
 * short, one-line tooltip (no statistics).
 */
type TipZone = 'card' | 'edit' | 'value' | 'decrease' | 'increase' | 'save' | 'cancel'

interface CardTip {
  description: string
  details: [string, string][]
}

const CONTROL_TIPS: Record<
  Exclude<TipZone, 'card'>,
  { icon: IconType; title: (l: string) => string }
> = {
  edit: { icon: Edit3, title: (l) => `Edit ${l} target` },
  value: { icon: Keyboard, title: () => 'Target value' },
  decrease: { icon: Minus, title: () => 'Decrease' },
  increase: { icon: Plus, title: () => 'Increase' },
  save: { icon: Check, title: () => 'Save target' },
  cancel: { icon: X, title: () => 'Cancel' },
}

/** 0 → 1, safe against a zero / invalid target. */
const ratio = (current: number, target: number) => (target > 0 ? Math.min(current / target, 1) : 0)

const percentOf = (current: number, target: number) =>
  current >= target ? 100 : Math.floor(ratio(current, target) * 100)

const clampTarget = (v: number) => Math.min(MAX_TARGET, Math.max(MIN_TARGET, v))

/** Returns a valid integer target, or null when the input is not acceptable. */
const parseTarget = (raw: string): number | null => {
  if (!/^\d+$/.test(raw)) return null
  const value = Number(raw)
  return value >= MIN_TARGET && value <= MAX_TARGET ? value : null
}

// "25 min" / "1h" / "1h 25m"
function formatMinutes(total: number) {
  const mins = Math.max(0, Math.round(total))
  if (mins < 60) return `${mins} min`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

function shortDate(key: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
  if (!m) return key
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })
}

/**
 * Progress is derived from the *persisted* per-day history so it survives a
 * page refresh and rolls over correctly at midnight. (The live session counter
 * is cumulative and would double-count across week / month.)
 */
function computeProgress(history: ReadonlyArray<Day>, now: Date) {
  const byDate = new Map<string, number>()
  for (const entry of history) {
    byDate.set(entry.date, (byDate.get(entry.date) ?? 0) + entry.sessions)
  }

  // Last 7 days, oldest → today.
  const weekDays: WeekDay[] = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now)
    d.setDate(d.getDate() - (6 - i))
    const key = dateKey(d)
    return {
      date: key,
      sessions: byDate.get(key) ?? 0,
      day: d.toLocaleDateString('en-US', { weekday: 'short' }),
    }
  })

  const today = weekDays[6].sessions
  const week = weekDays.reduce((s, d) => s + d.sessions, 0)

  const dayOfMonth = now.getDate()
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const monthStart = dateKey(new Date(now.getFullYear(), now.getMonth(), 1))
  let month = 0
  for (const [date, sessions] of byDate) {
    if (date >= monthStart) month += sessions
  }

  return { today, week, month, weekDays, monthStart, dayOfMonth, daysInMonth }
}

const keepFocus = (e: ReactMouseEvent) => e.preventDefault()

/* -------------------------------------------------------------------------- */
/*  GoalRow                                                                   */
/* -------------------------------------------------------------------------- */

interface GoalRowProps {
  label: string
  period: string
  current: number
  target: number
  onUpdateTarget?: (value: number) => void
  onHover?: (e: ReactMouseEvent, zone: TipZone, text: string) => void
  onHoverEnd?: () => void
}

function GoalRow({
  label,
  period,
  current,
  target,
  onUpdateTarget,
  onHover,
  onHoverEnd,
}: GoalRowProps) {
  const reduceMotion = useReducedMotion()
  const [editing, setEditing] = useState(false)
  const [hasToggled, setHasToggled] = useState(false) // skip the swap animation on first paint
  const [draft, setDraft] = useState(String(target))
  const [justSaved, setJustSaved] = useState(false)

  // draftRef mirrors `draft` so press-and-hold stepping never reads a stale value.
  const draftRef = useRef(String(target))
  const closingRef = useRef(false) // guards double-commit (Escape → unmount → blur)
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const holdRef = useRef<{
    delay?: ReturnType<typeof setTimeout>
    tick?: ReturnType<typeof setInterval>
  }>({})

  const lower = label.toLowerCase()
  const parsed = parseTarget(draft)
  const invalid = parsed === null
  const dirty = parsed !== null && parsed !== target
  const diff = parsed !== null ? parsed - target : 0
  const base = parsed ?? target
  const atMin = base <= MIN_TARGET
  const atMax = base >= MAX_TARGET

  // While editing, the ring previews the value being typed.
  const shownTarget = editing && parsed !== null ? parsed : target
  const done = current >= shownTarget
  const pct = percentOf(current, shownTarget)
  const remaining = Math.max(0, shownTarget - current)
  const surplus = Math.max(0, current - shownTarget)

  const updateDraft = (value: string) => {
    draftRef.current = value
    setDraft(value)
  }

  const stopHold = () => {
    clearTimeout(holdRef.current.delay)
    clearInterval(holdRef.current.tick)
    holdRef.current = {}
  }

  useEffect(
    () => () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current)
      clearTimeout(holdRef.current.delay)
      clearInterval(holdRef.current.tick)
    },
    [],
  )

  const flashSaved = () => {
    setJustSaved(true)
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current)
    savedTimerRef.current = setTimeout(() => setJustSaved(false), SAVED_FLASH_MS)
  }

  /** Moves the draft by `delta`. Returns false when it can't move any further. */
  const step = (delta: number) => {
    const from = parseTarget(draftRef.current) ?? target
    const next = clampTarget(from + delta)
    if (next === from) return false
    updateDraft(String(next))
    return true
  }

  /** Press once = one step; keep holding = fast repeat. */
  const startHold = (delta: number) => {
    stopHold()
    if (!step(delta)) {
      playUiSound('cancel') // already at the min / max
      return
    }
    playUiSound('click') // once per press; the fast repeat while holding stays silent
    holdRef.current.delay = setTimeout(() => {
      holdRef.current.tick = setInterval(() => {
        if (!step(delta)) stopHold()
      }, HOLD_INTERVAL_MS)
    }, HOLD_DELAY_MS)
  }

  const startEdit = () => {
    closingRef.current = false
    updateDraft(String(target))
    setHasToggled(true)
    setEditing(true)
    onHoverEnd?.() // the control under the cursor changed; the next mouse move shows the right tip
    playUiSound('click')
  }

  /** Close the editor. Saves only when asked, valid and actually changed. */
  const finish = (save: boolean, hideTip = true) => {
    if (closingRef.current) return
    closingRef.current = true
    stopHold()

    if (save && parsed !== null && parsed !== target && onUpdateTarget) {
      onUpdateTarget(parsed)
      playUiSound('taskDone')
      flashSaved()
    } else if (!save && dirty) {
      // Only discarding a real change makes a sound; closing an untouched editor is silent.
      playUiSound('cancel')
    }
    setEditing(false)
    if (hideTip) onHoverEnd?.()
  }

  // Keyboard save (Enter): stays open when the value is invalid.
  const submit = () => {
    if (invalid) {
      playUiSound('cancel')
      return
    }
    finish(true)
  }

  // One-line, statistic-free tooltip text for each control.
  const controlText = (zone: TipZone): string => {
    switch (zone) {
      case 'edit':
        return 'Click to change this goal.'
      case 'value':
        return `Type ${MIN_TARGET}–${MAX_TARGET}, or press ↑ ↓ (Shift for ±5).`
      case 'decrease':
      case 'increase':
        return 'Click, or hold to repeat. Shift for ±5.'
      case 'save':
        if (invalid) return `Enter a number from ${MIN_TARGET} to ${MAX_TARGET} first.`
        if (dirty) return `Set the ${lower} goal to ${parsed} sessions.`
        return 'Change the value to enable saving.'
      case 'cancel':
        return dirty ? `Discard changes and keep ${target}.` : 'Close the editor.'
      default:
        return ''
    }
  }

  const handleHover = (e: ReactMouseEvent<HTMLDivElement>) => {
    const attr = (e.target as Element).closest('[data-tip-zone]')?.getAttribute('data-tip-zone')
    const zone = (attr as TipZone | null) ?? 'card'
    onHover?.(e, zone, zone === 'card' ? '' : controlText(zone))
  }

  const stepButton = (dir: -1 | 1) => {
    const atLimit = dir < 0 ? atMin : atMax
    const Icon = dir < 0 ? Minus : Plus
    return (
      <button
        type="button"
        tabIndex={-1}
        // The press sound is played on pointer down; the click after release stays silent.
        data-silent
        data-tip-zone={dir < 0 ? 'decrease' : 'increase'}
        aria-label={dir < 0 ? 'Decrease target' : 'Increase target'}
        aria-disabled={atLimit}
        onMouseDown={keepFocus}
        onPointerDown={(e) => {
          if (e.button === 0) startHold(dir * (e.shiftKey ? 5 : 1))
        }}
        onPointerUp={stopHold}
        onPointerLeave={stopHold}
        onPointerCancel={stopHold}
        className={[
          // +/− only on cards wide enough; narrow cards keep just the number box.
          'hidden h-full w-6 shrink-0 items-center justify-center transition-colors @[20rem]:flex',
          atLimit
            ? 'cursor-not-allowed text-muted-foreground/35'
            : 'cursor-pointer text-muted-foreground hover:bg-secondary hover:text-foreground active:bg-primary/15 active:text-primary',
        ].join(' ')}
      >
        <Icon className="h-3.5 w-3.5" />
      </button>
    )
  }

  return (
    <div
      role="group"
      aria-label={`${label} goal`}
      onMouseEnter={handleHover}
      onMouseMove={handleHover}
      onMouseLeave={onHoverEnd}
      className={[
        'group relative flex min-w-0 max-w-full items-center gap-3 rounded-xl border px-3 py-2',
        justSaved ? 'border-primary/60 bg-primary/5' : 'border-border/70 bg-secondary/30',
        // Lift effect: transform only → no layout shift, neighbours and total
        // height stay untouched. z-10 lets the shadow float over siblings.
        'transform-gpu transition-[transform,box-shadow,border-color,background-color] duration-200 ease-out',
        'hover:z-10 hover:-translate-y-0.5 hover:border-primary/30 hover:bg-secondary/50 hover:shadow-md',
        'focus-within:z-10 focus-within:border-primary/30 focus-within:bg-secondary/50',
        'motion-reduce:transition-none motion-reduce:hover:translate-y-0',
      ].join(' ')}
    >
      {/* Progress ring */}
      <div
        role="progressbar"
        aria-label={`${label} progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="relative hidden shrink-0 @[15rem]:block"
      >
        <svg width={RING_SIZE} height={RING_SIZE} viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}>
          <circle
            cx={RING_CENTER}
            cy={RING_CENTER}
            r={RING_RADIUS}
            fill="none"
            stroke="var(--color-secondary)"
            strokeWidth={RING_STROKE}
          />
          <motion.circle
            cx={RING_CENTER}
            cy={RING_CENTER}
            r={RING_RADIUS}
            fill="none"
            stroke="var(--color-primary)"
            strokeWidth={RING_STROKE}
            strokeLinecap="round"
            strokeDasharray={RING_CIRCUMFERENCE}
            transform={`rotate(-90 ${RING_CENTER} ${RING_CENTER})`}
            initial={{ strokeDashoffset: RING_CIRCUMFERENCE }}
            animate={{ strokeDashoffset: RING_CIRCUMFERENCE * (1 - pct / 100) }}
            transition={{ duration: 0.45, ease: 'easeOut' }}
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="text-[0.7rem] font-bold tabular-nums text-foreground">{pct}</span>
        </div>
      </div>

      {/* Right block — both modes are exactly 28px + 2px + 16px tall,
          so toggling the editor never changes the card's height. */}
      {/* While editing, anything wider than the card is clipped instead of spilling out. */}
      <div className={`min-w-0 flex-1 ${editing ? 'overflow-x-clip' : ''}`}>
        <motion.div
          key={editing ? 'edit' : 'view'}
          initial={hasToggled && !reduceMotion ? { opacity: 0, y: 3 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16, ease: 'easeOut' }}
        >
          {/* Line A */}
          {editing ? (
            <div className="flex h-7 items-center gap-2">
              <p className="min-w-0 flex-1 truncate text-[0.9rem] font-semibold text-foreground">
                {label}
              </p>

              {/* Controls are grouped on the right: − [value] +  Save  x */}
              <div
                className="flex h-full min-w-0 shrink-0 items-center gap-1.5"
                onBlur={(e) => {
                  // Clicking away discards the draft. Only Save / Enter commit it.
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    finish(false, false)
                  }
                }}
              >
                <div
                  data-tip-zone="value"
                  className={[
                    'flex h-full shrink-0 items-center overflow-hidden rounded-lg border bg-background transition-[border-color,box-shadow]',
                    'focus-within:ring-[3px]',
                    invalid
                      ? 'border-destructive focus-within:ring-destructive/20'
                      : dirty
                        ? 'border-primary/60 focus-within:ring-primary/20'
                        : 'border-border focus-within:border-primary/60 focus-within:ring-primary/20',
                  ].join(' ')}
                >
                  {stepButton(-1)}
                  <Input
                    autoFocus
                    value={draft}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={String(MAX_TARGET).length}
                    aria-label={`${label} goal target`}
                    aria-invalid={invalid}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => updateDraft(e.target.value.replace(/\D/g, ''))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        submit()
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        finish(false)
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault()
                        step(e.shiftKey ? 5 : 1)
                      } else if (e.key === 'ArrowDown') {
                        e.preventDefault()
                        step(e.shiftKey ? -5 : -1)
                      }
                    }}
                    className={[
                      'h-full w-8 shrink-0 rounded-none border-0 bg-transparent px-0 text-center text-sm font-semibold tabular-nums shadow-none transition-colors focus-visible:border-0 focus-visible:ring-0',
                      '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
                      invalid ? 'text-destructive' : dirty ? 'text-primary' : 'text-foreground',
                    ].join(' ')}
                    style={MONO_STYLE}
                  />
                  {stepButton(1)}
                </div>

                {/* Save reflects the editor state: idle → ready → invalid */}
                <button
                  type="button"
                  data-tip-zone="save"
                  aria-label="Save target"
                  aria-disabled={!dirty}
                  onMouseDown={keepFocus}
                  onClick={() => {
                    if (invalid) playUiSound('cancel')
                    else if (dirty) finish(true)
                  }}
                  className={[
                    'flex h-full shrink-0 items-center justify-center gap-1 rounded-lg px-2 text-xs font-medium transition-all duration-150',
                    invalid
                      ? 'cursor-not-allowed bg-destructive/10 text-destructive'
                      : dirty
                        ? 'cursor-pointer bg-primary text-primary-foreground shadow-sm hover:bg-primary/90 active:scale-95'
                        : 'cursor-not-allowed bg-secondary text-muted-foreground/70',
                  ].join(' ')}
                >
                  <Check className="h-3 w-3 shrink-0" />
                  {/* Text only when the card is wide enough; the icon alone otherwise. */}
                  <span className="hidden @[20rem]:inline">Save</span>
                </button>

                <button
                  type="button"
                  data-tip-zone="cancel"
                  aria-label="Cancel editing"
                  onMouseDown={keepFocus}
                  onClick={() => finish(false)}
                  className="hidden h-full w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border @[20rem]:flex text-muted-foreground transition-all duration-150 hover:bg-secondary hover:text-foreground active:scale-95"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <div className="flex h-7 items-center justify-between gap-2">
              <p className="min-w-0 truncate text-[0.9rem] font-semibold text-foreground">
                {label}
              </p>
              <button
                type="button"
                data-tip-zone="edit"
                onClick={startEdit}
                aria-label={`Edit ${lower} goal, currently ${target}`}
                className="-mr-1.5 flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 ring-1 ring-transparent transition-[background-color,box-shadow] hover:bg-foreground/10 hover:ring-foreground/15 active:bg-foreground/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                <span
                  className="text-[1.1rem] font-semibold leading-none tabular-nums text-foreground"
                  style={MONO_STYLE}
                >
                  {current}
                </span>
                <span className="text-[0.8rem] text-muted-foreground">/ {target}</span>
                <Edit3 className="ml-0.5 h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100" />
              </button>
            </div>
          )}

          {/* Line B */}
          <div className="mt-0.5 flex h-4 items-center justify-between gap-2 text-[0.7rem] leading-4">
            <span className="shrink-0 font-semibold uppercase tracking-wider text-muted-foreground">
              {period}
            </span>

            <span aria-live="polite" className="min-w-0 truncate text-muted-foreground">
              {editing ? (
                invalid ? (
                  <span className="text-destructive">
                    Use {MIN_TARGET}–{MAX_TARGET}
                  </span>
                ) : dirty ? (
                  <span className="tabular-nums text-foreground">
                    {target} → {parsed}{' '}
                    <span className={diff > 0 ? 'text-primary' : 'text-muted-foreground'}>
                      ({diff > 0 ? '+' : ''}
                      {diff})
                    </span>
                  </span>
                ) : (
                  'No changes'
                )
              ) : justSaved ? (
                <span className="inline-flex items-center gap-1 text-primary">
                  <Check className="h-3 w-3" />
                  Saved
                </span>
              ) : done ? (
                surplus > 0 ? (
                  `Reached · +${surplus}`
                ) : (
                  'Reached'
                )
              ) : (
                `${remaining} to go`
              )}
            </span>
          </div>
        </motion.div>
      </div>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/*  GoalsPanel                                                                */
/* -------------------------------------------------------------------------- */

export function GoalsPanel() {
  const { dailyGoal, weeklyGoal, monthlyGoal, dailyHistory, settings, updateGoals } = useStore(
    useShallow((s) => ({
      dailyGoal: s.dailyGoal,
      weeklyGoal: s.weeklyGoal,
      monthlyGoal: s.monthlyGoal,
      dailyHistory: s.dailyHistory,
      settings: s.settings,
      updateGoals: s.updateGoals,
    })),
  )

  const now = new Date()
  const { today, week, month, weekDays, monthStart, dayOfMonth, daysInMonth } = computeProgress(
    dailyHistory,
    now,
  )

  const overallPct = Math.floor(
    ((ratio(today, dailyGoal) + ratio(week, weeklyGoal) + ratio(month, monthlyGoal)) / 3) * 100,
  )

  /* ---- Card tooltip content (real data, same shape for all three cards) ---- */
  const duration = settings.pomodoroDuration
  const progressText = (c: number, t: number) => `${c}/${t} · ${percentOf(c, t)}%`

  let weekBest: WeekDay | null = null
  for (const d of weekDays) {
    if (d.sessions > 0 && (!weekBest || d.sessions > weekBest.sessions)) weekBest = d
  }
  const weekActiveDays = weekDays.filter((d) => d.sessions > 0).length

  const daysLeft = daysInMonth - dayOfMonth
  const monthRemaining = Math.max(0, monthlyGoal - month)
  const neededPerDay = monthRemaining > 0 ? (monthRemaining / (daysLeft + 1)).toFixed(1) : null
  const projected = Math.round((month / dayOfMonth) * daysInMonth)

  const rows: {
    label: string
    period: string
    icon: IconType
    current: number
    target: number
    onUpdate: (v: number) => void
    tip: CardTip
  }[] = [
    {
      label: 'Daily',
      period: 'Today',
      icon: Clock,
      current: today,
      target: dailyGoal,
      onUpdate: (v) => updateGoals({ daily: v }),
      tip: {
        description: 'Focus sessions completed today.',
        details: [
          ['Progress', progressText(today, dailyGoal)],
          ['Remaining', `${Math.max(0, dailyGoal - today)} sessions`],
          ['Focus time', formatMinutes(today * duration)],
          ['Avg per day', (week / 7).toFixed(1)],
        ],
      },
    },
    {
      label: 'Weekly',
      period: 'This week',
      icon: CalendarDays,
      current: week,
      target: weeklyGoal,
      onUpdate: (v) => updateGoals({ weekly: v }),
      tip: {
        description: 'Sessions completed over the last 7 days.',
        details: [
          ['Progress', progressText(week, weeklyGoal)],
          ['Best day', weekBest ? `${weekBest.day} (${weekBest.sessions})` : '-'],
          ['Active days', `${weekActiveDays}/7`],
          ['Avg per day', (week / 7).toFixed(1)],
        ],
      },
    },
    {
      label: 'Monthly',
      period: 'This month',
      icon: Calendar,
      current: month,
      target: monthlyGoal,
      onUpdate: (v) => updateGoals({ monthly: v }),
      tip: {
        description: `Sessions completed since ${shortDate(monthStart)}.`,
        details: [
          ['Progress', progressText(month, monthlyGoal)],
          ['Days left', `${daysLeft}`],
          ['Needed per day', neededPerDay ? `${neededPerDay} sessions` : 'Goal met'],
          ['On pace for', `${projected} sessions`],
        ],
      },
    },
  ]

  /* ---- Single shared tooltip that follows the cursor ----
     (portal + position:fixed, clamped to the viewport). Position is written
     straight to the DOM so mouse moves never re-render the panel. */
  const tooltipsEnabled = useTooltipsEnabled()
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  )
  const [hovered, setHovered] = useState(false)
  const [tipIndex, setTipIndex] = useState(0)
  const [zone, setZone] = useState<TipZone>('card')
  const [tipText, setTipText] = useState('')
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
  const showTip = (index: number, e: ReactMouseEvent, nextZone: TipZone, text: string) => {
    lastPos.current = { x: e.clientX, y: e.clientY }
    // Primitive values → React skips re-rendering when nothing changed.
    setTipIndex(index)
    setZone(nextZone)
    setTipText(text)
    setHovered(true)
    placeTip()
  }
  useLayoutEffect(placeTip, [hovered, tipIndex, zone, tipText, mounted])

  const activeRow = rows[tipIndex] ?? rows[0]
  const isCard = zone === 'card'
  const view: { icon: IconType; title: string; description: string; details?: [string, string][] } =
    isCard
      ? {
          icon: activeRow.icon,
          title: `${activeRow.label} goal`,
          description: activeRow.tip.description,
          details: activeRow.tip.details,
        }
      : {
          icon: CONTROL_TIPS[zone].icon,
          title: CONTROL_TIPS[zone].title(activeRow.label.toLowerCase()),
          description: tipText,
        }
  const ActiveIcon = view.icon

  return (
    // @container: the rows below adapt to the card's own width, not the viewport.
    <div className="@container flex h-full min-w-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10">
            <Target className="h-3.5 w-3.5 text-primary" />
          </div>
          <h3 className="min-w-0 truncate text-[0.9375rem] font-semibold text-foreground">Goals</h3>
        </div>
        {/* "overall" goes first on narrow cards, then the whole counter. */}
        <span className="hidden shrink-0 whitespace-nowrap text-[0.72rem] tabular-nums text-muted-foreground @[10rem]:block">
          {overallPct}%<span className="hidden @[16rem]:inline"> overall</span>
        </span>
      </div>

      {/* -m-1 + p-1 gives the lift/shadow room so ancestors with overflow
          clipping don't cut it, with zero net change in layout size. */}
      <div className="-m-1 flex min-w-0 flex-1 flex-col gap-2 p-1">
        {rows.map((row, i) => (
          <GoalRow
            key={row.label}
            label={row.label}
            period={row.period}
            current={row.current}
            target={row.target}
            onUpdateTarget={row.onUpdate}
            onHover={(e, z, text) => showTip(i, e, z, text)}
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
            className={`pointer-events-none fixed left-0 top-0 z-9999 max-w-[calc(100vw-1.5rem)] [@media(hover:none)]:hidden rounded-lg border border-border bg-popover px-3 py-2.5 text-popover-foreground shadow-md transition-opacity duration-150 ${
              isCard ? 'w-60' : 'w-max max-w-56'
            } ${hovered ? 'opacity-100' : 'opacity-0'}`}
          >
            <div className="flex items-center gap-1.5">
              <ActiveIcon className="h-3.5 w-3.5 shrink-0 text-primary" />
              <p className="text-xs font-semibold text-foreground">{view.title}</p>
            </div>
            <p className="mt-1 text-xs leading-snug text-muted-foreground">{view.description}</p>

            {view.details && (
              <dl className="mt-2 space-y-1 border-t border-border pt-2">
                {view.details.map(([k, v]) => (
                  <div key={k} className="flex items-baseline justify-between gap-3 text-xs">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="font-semibold tabular-nums text-foreground" style={MONO_STYLE}>
                      {v}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>,
          document.body,
        )}
    </div>
  )
}
