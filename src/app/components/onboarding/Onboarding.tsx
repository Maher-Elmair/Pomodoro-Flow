import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import Image from 'next/image'
import { createPortal } from 'react-dom'
import { useReducedMotion } from 'motion/react'
import {
  BarChart3,
  Check,
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  ListPlus,
  MousePointerClick,
  Pencil,
  Play,
  Crosshair,
  Gauge,
  History,
  Keyboard,
  Quote,
  SlidersHorizontal,
  Rocket,
  Target,
  Trophy,
  Volume2,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '../ui/button'
import { Switch } from '../ui/switch'
import { playUiSound } from '../../lib/sounds'
import { useStore } from '../../stores/useStore'
import {
  applySampleTasks,
  presentSampleTaskIds,
  useOnboardingStore,
} from '../../stores/onboardingStore'
import {
  ONBOARDING_HEADER_FLOAT_EVENT,
  ONBOARDING_STEP_COUNT,
  SAMPLE_TASKS,
  TOUR_DOCK_BREAKPOINT,
  placeTourCard,
  shouldAutoStartOnboarding,
  tourKeyDecision,
  tourScrollTop,
  type Box,
} from '../../domain/onboarding/onboarding.rules'
import {
  labelForCode,
  resolveShortcuts,
  type ShortcutAction,
} from '../../domain/shortcuts/shortcuts'
import { useAuthSession } from '../../hooks/useAuthSession'
import { useSyncStatus } from '../../hooks/useSyncStatus'

// ═════════════════════════════════════════════════════════════════════════════
// Steps
// ═════════════════════════════════════════════════════════════════════════════

/**
 * What the user has to do in the page to move on. The tour watches the real app, so a step is
 * finished by using the app, not by pressing "Next".
 */
interface StepGoal {
  kind: 'click' | 'addTask' | 'pickTask' | 'startTimer'
  /** For `click`: the element (inside the page) that has to be pressed. */
  selector?: string
  hint: string
  done: string
}

interface StepDef {
  id: string
  icon: LucideIcon
  /** CSS selector of the highlighted element (a `data-tour` attribute), or null for none. */
  target: string | null
  title: string
  body: string
  goal?: StepGoal
  /** The element may be missing or hidden in some layouts; the step then has no spotlight. */
  optional?: boolean
  /**
   * Outline only the controls (buttons) inside the target, with more air around them. Used for
   * the header, whose container is larger than, and shaped differently from, its controls.
   */
  fit?: 'controls'
  /** Everything inside the highlighted area is shown but cannot be used: a press only continues. */
  inert?: boolean
  /** Shortcuts the user may use during this step (everything else is locked). */
  allowKeys?: ShortcutAction[]
}

/** The common goal: press the highlighted element. */
const pressGoal = (selector: string, hint = 'Press the highlighted area', done = 'Got it') => ({
  kind: 'click' as const,
  selector,
  hint,
  done,
})

const DONE_TAIL =
  'Open Settings to change almost everything, from timer lengths, sounds and goals to shortcuts and the header layout, and shape PomodoroFlow around the way you work. You can replay this tour from there any time.'
const DONE_BODY = `The page is yours again. ${DONE_TAIL}`

/** The five header controls, in header order, with the shortcut action that opens each. */
const HEADER_TOOLS: { action: ShortcutAction; label: string }[] = [
  { action: 'focusMode', label: 'Focus Mode' },
  { action: 'notifications', label: 'Notifications' },
  { action: 'toggleTheme', label: 'Switch theme' },
  { action: 'openSettings', label: 'Settings' },
  { action: 'account', label: 'Account' },
]

const STEPS: readonly StepDef[] = [
  {
    id: 'open',
    icon: MousePointerClick,
    target: '[data-tour="add-task"]',
    title: "Welcome. Let's add a task",
    body: 'Everything starts with a task. Press the highlighted button to begin.',
    goal: pressGoal('[data-tour="add-task"]', 'Press Add task', 'Nice, the form is open'),
    allowKeys: ['newTask'],
  },
  {
    id: 'add',
    icon: Pencil,
    target: '[data-tour="tasks"]',
    title: 'Name your task',
    body: 'Type what you want to get done, then press Enter to save it.',
    goal: { kind: 'addTask', hint: 'Type a title and press Enter', done: 'Task added' },
  },
  {
    id: 'pick',
    icon: ListPlus,
    target: '[data-tour="tasks"]',
    title: 'Choose what to focus on',
    body: 'Press a task in the list to make it your active one.',
    goal: { kind: 'pickTask', hint: 'Press a task', done: 'Task selected' },
  },
  {
    id: 'start',
    icon: Play,
    target: '[data-tour="timer"]',
    title: 'Start your session',
    body: 'Press Start to begin the timer. Your session counts toward the active task.',
    goal: { kind: 'startTimer', hint: 'Press Start', done: 'Session started' },
    allowKeys: ['startPause'],
  },
  {
    id: 'focus',
    icon: Crosshair,
    target: '[data-tour="focus"]',
    title: 'Your focus area',
    body: 'The task you picked appears here as your current focus, with the rest of your queue below it.',
    goal: pressGoal('[data-tour="focus"]'),
  },
  {
    id: 'today',
    icon: CalendarCheck,
    target: '[data-tour="today"]',
    title: 'Today at a glance',
    body: 'Focus time, finished sessions, completed tasks and your streak for the day, all in one place.',
    goal: pressGoal('[data-tour="today"]'),
  },
  {
    id: 'overview',
    icon: Gauge,
    target: '[data-tour="stats"]',
    title: 'Performance overview',
    body: 'Focus time for today, this week and this month, plus your streak, score and all-time totals.',
    goal: pressGoal('[data-tour="stats"]'),
  },
  {
    id: 'history',
    icon: History,
    target: '[data-tour="history"]',
    title: 'Session history',
    body: 'Every finished session is logged here with its task and length, so you can look back at your days.',
    goal: pressGoal('[data-tour="history"]'),
  },
  {
    id: 'stats',
    icon: BarChart3,
    target: '[data-tour="analytics"]',
    title: 'See how you are doing',
    body: 'Every finished session feeds these charts. Switch tabs to explore, then press anywhere here to continue.',
    goal: pressGoal('[data-tour="analytics"]'),
  },
  {
    id: 'goals',
    icon: Target,
    target: '[data-tour="goals"]',
    title: 'Set your goals',
    body: 'Daily, weekly and monthly goals fill up as you complete sessions. Adjust them in Settings.',
    goal: pressGoal('[data-tour="goals"]'),
  },
  {
    id: 'achievements',
    icon: Trophy,
    target: '[data-tour="achievements"]',
    title: 'Earn achievements',
    body: 'Milestones unlock as you build the habit, from your first focus session to long streaks.',
    goal: pressGoal('[data-tour="achievements"]'),
  },
  {
    id: 'sounds',
    icon: Volume2,
    target: '[data-tour="sounds"]',
    title: 'Ambient sounds',
    body: 'Mix background sounds like rain or white noise to stay in the zone while you work.',
    goal: pressGoal('[data-tour="sounds"]'),
  },
  {
    id: 'motivation',
    icon: Quote,
    target: '[data-tour="motivation"]',
    title: 'Daily motivation',
    body: 'A fresh thought for each day, to help you sit down and start.',
    goal: pressGoal('[data-tour="motivation"]'),
  },
  {
    id: 'shortcuts',
    icon: Keyboard,
    target: '[data-tour="shortcuts"]',
    title: 'Work faster with shortcuts',
    body: 'Every main action has a key. Press K any time to open the command palette.',
    goal: pressGoal('[data-tour="shortcuts"]'),
  },
  {
    id: 'tools',
    icon: SlidersHorizontal,
    target: '[data-tour="header-actions"]',
    title: 'Your header controls',
    body: 'Five controls live in the header, each with its own key. They are only shown here, so nothing opens during the tour.',
    optional: true,
    inert: true,
    fit: 'controls',
    goal: pressGoal('[data-tour="header-actions"]', 'Press the highlighted area', 'Got it'),
  },
  {
    id: 'done',
    icon: Rocket,
    target: null,
    title: "You're all set",
    body: DONE_BODY,
  },
]

if (STEPS.length !== ONBOARDING_STEP_COUNT) {
  throw new Error('ONBOARDING_STEP_COUNT must match the number of tour steps')
}

// ═════════════════════════════════════════════════════════════════════════════
// Small pieces
// ═════════════════════════════════════════════════════════════════════════════

const MONO_STYLE = { fontFamily: "'JetBrains Mono', monospace" } as const

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd
      className="inline-flex h-4 min-w-4 items-center justify-center rounded border border-border bg-secondary px-1 text-[0.625rem] font-semibold text-muted-foreground"
      style={MONO_STYLE}
    >
      {children}
    </kbd>
  )
}

/** One thin line along the top edge of the card; its filled part grows with the steps. */
function ProgressLine({ step }: { step: number }) {
  const pct = ((step + 1) / ONBOARDING_STEP_COUNT) * 100
  return (
    <div
      role="progressbar"
      aria-label="Tour progress"
      aria-valuemin={1}
      aria-valuemax={ONBOARDING_STEP_COUNT}
      aria-valuenow={step + 1}
      className="absolute inset-x-0 top-0 h-0.5 bg-secondary"
    >
      <div
        className="h-full rounded-r-full bg-primary transition-[width] duration-300 ease-out motion-reduce:transition-none"
        style={{ width: `${pct}%` }}
      />
    </div>
  )
}

interface TipProps {
  step: number
  achieved: boolean
  running: boolean
  /** The step's element is not on screen, so a press anywhere continues. */
  anywhere: boolean
}

/** The words of the current step. */
function TipContent({ step, achieved, running, anywhere }: TipProps) {
  const def = STEPS[step]
  const Icon = def.icon
  const bindings = useStore((s) => s.settings.shortcuts)
  const map = resolveShortcuts(bindings)
  const isDone = def.id === 'done'
  const body = isDone && running ? `The timer is running. ${DONE_TAIL}` : def.body
  const keys: { action: ShortcutAction; label: string }[] = isDone
    ? []
    : def.id === 'tools'
      ? HEADER_TOOLS
      : (def.allowKeys ?? []).map((action) => ({
          action,
          label: action === 'newTask' ? 'New task' : 'Start or pause',
        }))

  return (
    <div key={step} className="animate-in fade-in-0 duration-200 motion-reduce:animate-none">
      <div className="flex items-center gap-2.5">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
          <Icon className="size-4" aria-hidden="true" />
        </span>
        <p className="min-w-0 flex-1 text-sm leading-tight font-semibold text-foreground">
          {def.title}
        </p>
        <span
          className="shrink-0 text-[0.625rem] font-semibold text-muted-foreground"
          style={MONO_STYLE}
        >
          {step + 1}/{ONBOARDING_STEP_COUNT}
        </span>
      </div>

      <p className="mt-2 text-[0.8125rem] leading-normal text-muted-foreground">{body}</p>

      {def.goal && (
        <div
          className={`mt-2.5 flex items-center gap-2 rounded-md border px-2 py-1.5 text-[0.6875rem] font-semibold transition-colors ${
            achieved
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
              : 'border-primary/30 bg-primary/10 text-primary'
          }`}
        >
          {achieved ? (
            <Check className="size-3 shrink-0" aria-hidden="true" />
          ) : (
            <span
              aria-hidden="true"
              className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary motion-reduce:animate-none"
            />
          )}
          {achieved ? def.goal.done : anywhere ? 'Press anywhere to continue' : def.goal.hint}
        </div>
      )}

      {keys.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.6875rem] text-muted-foreground">
          {keys.map(({ action, label }) => (
            <span key={action} className="inline-flex items-center gap-1.5">
              {label}
              <Kbd>{labelForCode(map[action])}</Kbd>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

// ═════════════════════════════════════════════════════════════════════════════
// Auto start
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Starts the tour once for a brand new user. It waits a moment so a signed-in account has a
 * chance to pull its data first, and it never opens on top of a dialog, Focus Mode or a
 * running timer.
 */
function useOnboardingAutoStart() {
  const { user } = useAuthSession()
  const { status: syncStatus } = useSyncStatus()
  const signedIn = !!user

  useEffect(() => {
    useOnboardingStore.getState().load()
    if (signedIn && syncStatus === 'syncing') return

    let timer: ReturnType<typeof setTimeout> | undefined
    const attempt = () => {
      const ob = useOnboardingStore.getState()
      if (ob.running || ob.record.status !== 'pending') return
      const root = useStore.getState()
      const eligible = shouldAutoStartOnboarding({
        status: ob.record.status,
        taskCount: root.tasks.length,
        sessionCount: root.sessionHistory.length + root.dailyHistory.length,
      })
      if (!eligible) return
      const busy =
        root.isFocusMode ||
        root.isRunning ||
        document.querySelector('[role="dialog"],[role="alertdialog"]') !== null
      if (busy) {
        timer = setTimeout(attempt, 2000)
        return
      }
      ob.start()
    }
    timer = setTimeout(attempt, signedIn ? 2500 : 1200)
    return () => clearTimeout(timer)
  }, [signedIn, syncStatus])
}

// ═════════════════════════════════════════════════════════════════════════════
// Tour
// ═════════════════════════════════════════════════════════════════════════════

/** Space kept around the highlighted element (the part of the page that stays usable). */
const SPOT_PAD = 4
/** Air around the controls of a `fit: 'controls'` step, and the corner radius of its outline. */
const CONTROLS_PAD = 8
const CONTROLS_RADIUS = 14
/** Height of the app's fixed bottom bar on small screens (3.5rem) plus a little air. */
const MOBILE_BAR_HEIGHT = 64
/** Pause before a finished step moves on, so the "done" state can be seen. */
const ADVANCE_DELAY_MS = 900
/** Distance from the top of the screen for a card docked at the top (below the header). */
const DOCK_TOP_OFFSET = 72
/** Time the page may rest after a scroll before the tour checks the target's place again. */
const SCROLL_SETTLE_MS = 120

const FINE_POINTER = '(hover: hover) and (pointer: fine)'
function subscribeFinePointer(onChange: () => void) {
  const mq = window.matchMedia(FINE_POINTER)
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}
const getFinePointer = () => window.matchMedia(FINE_POINTER).matches

/** True for an element that stays put on screen while the page scrolls (fixed or sticky). */
function isPinned(el: Element) {
  for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
    const position = getComputedStyle(n).position
    if (position === 'fixed' || position === 'sticky') return true
  }
  return false
}

/** The smallest box around the visible buttons inside `el`, or null when there are none. */
function controlsBox(el: Element): Box | null {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  el.querySelectorAll('button').forEach((b) => {
    const r = b.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) return
    left = Math.min(left, r.left)
    top = Math.min(top, r.top)
    right = Math.max(right, r.right)
    bottom = Math.max(bottom, r.bottom)
  })
  if (!Number.isFinite(left)) return null
  return {
    x: Math.round(left),
    y: Math.round(top),
    w: Math.round(right - left),
    h: Math.round(bottom - top),
  }
}

function isEditable(t: EventTarget | null) {
  if (!(t instanceof HTMLElement)) return false
  return t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)
}

interface Measure {
  target: Box | null
  vw: number
  vh: number
  /** Corner radius of the highlighted element, so the spotlight hugs it. */
  radius: number
  /** A dialog or sheet is open on top of the page; the tour steps aside meanwhile. */
  paused: boolean
}

function sameMeasure(a: Measure, b: Measure) {
  return (
    a.vw === b.vw &&
    a.vh === b.vh &&
    a.paused === b.paused &&
    a.radius === b.radius &&
    a.target?.x === b.target?.x &&
    a.target?.y === b.target?.y &&
    a.target?.w === b.target?.w &&
    a.target?.h === b.target?.h &&
    (a.target === null) === (b.target === null)
  )
}

function Tour() {
  const step = useOnboardingStore((s) => s.step)
  const baseline = useOnboardingStore((s) => s.baseline)
  const visit = useOnboardingStore((s) => s.visit)
  const next = useOnboardingStore((s) => s.next)
  const back = useOnboardingStore((s) => s.back)
  const end = useOnboardingStore((s) => s.end)
  const reduceMotion = useReducedMotion()
  const finePointer = useSyncExternalStore(subscribeFinePointer, getFinePointer, () => false)

  const running = useStore((s) => s.isRunning)
  const shortcutBindings = useStore((s) => s.settings.shortcuts)
  const samplesPresent = useStore(
    (s) => s.tasks.length > 0 && presentSampleTaskIds().length === SAMPLE_TASKS.length,
  )

  const def = STEPS[step]
  const isFirst = step === 0
  const isLast = step === ONBOARDING_STEP_COUNT - 1

  // Did the user do what the step asks? Compared with how the app looked when the step began.
  const [clickedVisit, setClickedVisit] = useState<number | null>(null)
  const storeAchieved = useStore((s) => {
    switch (def.goal?.kind) {
      case 'addTask':
        return s.tasks.length > baseline.tasks
      case 'pickTask':
        return s.activeTaskId !== baseline.activeTaskId
      case 'startTimer':
        // Any change counts, so a step visited again (timer already running) still responds.
        return s.isRunning !== baseline.running
      default:
        return false
    }
  })
  const achieved = storeAchieved || (def.goal?.kind === 'click' && clickedVisit === visit)

  const cardRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<{ from: number; to: number; start: number; duration: number } | null>(
    null,
  )
  const lastScrollEndRef = useRef(0)
  const missingSinceRef = useRef(0)
  const [m, setM] = useState<Measure | null>(null)

  // Touch and narrow screens dock the card at the bottom; otherwise it sits beside the target.
  const docked = !finePointer || !m?.target || m.vw < TOUR_DOCK_BREAKPOINT

  // Place the card before paint, so it never flashes in the wrong spot.
  useLayoutEffect(() => {
    const el = cardRef.current
    if (!el || !m) return
    const { offsetWidth: w, offsetHeight: h } = el

    if (docked || !m.target) {
      const bottom = m.vw < TOUR_DOCK_BREAKPOINT ? MOBILE_BAR_HEIGHT + 8 : 16
      el.style.left = `${(m.vw - w) / 2}px`
      // A target in the lower half of the screen keeps the card at the top, clear of it, so the
      // page never needs extra room at its end.
      if (m.target && m.target.y + m.target.h / 2 > m.vh / 2) {
        el.style.top = `${m.vw < TOUR_DOCK_BREAKPOINT ? 12 : DOCK_TOP_OFFSET}px`
      } else {
        el.style.top = `calc(${m.vh - h - bottom}px - env(safe-area-inset-bottom))`
      }
    } else {
      const pos = placeTourCard(m.target, m.vw, m.vh, w, h)
      el.style.left = `${Math.round(pos.x)}px`
      el.style.top = `${Math.round(pos.y)}px`
    }
  }, [m, docked, step, achieved, samplesPresent])

  // Finishing the tour (button or Enter) ends with the same sound as a completed session.
  const advance = useCallback(() => {
    if (step === ONBOARDING_STEP_COUNT - 1) playUiSound('sessionComplete')
    next()
  }, [step, next])
  const skip = useCallback(() => end('skipped'), [end])

  // A finished step moves on by itself, shortly after.
  useEffect(() => {
    if (!achieved) return
    const t = setTimeout(advance, ADVANCE_DELAY_MS)
    return () => clearTimeout(t)
  }, [achieved, advance])

  // Watch the page every frame: where the highlighted element is, whether a dialog is open, and
  // whether the element sits where the tour wants it. Panels load lazily and change height, so
  // the tour keeps nudging the scroll until the element settles (the user cannot scroll by
  // hand). State only changes when a value really changed.
  useEffect(() => {
    let raf = 0
    missingSinceRef.current = 0
    scrollRef.current = null
    const tick = () => {
      let target: Box | null = null
      let radius = 0
      const paused = document.querySelector('[role="dialog"],[role="alertdialog"]') !== null
      if (def.target) {
        const el = document.querySelector(def.target)
        const r0 = el?.getBoundingClientRect()
        // An element that is hidden in this layout (no size) counts as missing.
        if (el && r0 && r0.width > 0 && r0.height > 0) {
          const r = r0
          radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0
          target = {
            x: Math.round(r.left),
            y: Math.round(r.top),
            w: Math.round(r.width),
            h: Math.round(r.height),
          }
          if (def.fit === 'controls') {
            const fitted = controlsBox(el)
            if (fitted) {
              target = fitted
              // Hug the container's own corners (the round floating menu) when they are rounder.
              radius = Math.max(CONTROLS_RADIUS, radius + CONTROLS_PAD) - CONTROLS_PAD
            }
          }
          const now = performance.now()
          const anim = scrollRef.current
          if (anim) {
            // Our own scroll: one steady ease over a time that grows a little with the distance.
            const t = Math.min(1, (now - anim.start) / anim.duration)
            const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
            window.scrollTo({ top: anim.from + (anim.to - anim.from) * eased, behavior: 'instant' })
            if (t >= 1) {
              scrollRef.current = null
              lastScrollEndRef.current = now
            }
          } else if (
            !paused &&
            !isPinned(el) &&
            now - lastScrollEndRef.current > SCROLL_SETTLE_MS
          ) {
            const top = tourScrollTop({
              scrollY: window.scrollY,
              targetY: r.top,
              targetH: r.height,
              vh: window.innerHeight,
              vw: window.innerWidth,
              maxScroll: document.documentElement.scrollHeight - window.innerHeight,
            })
            const distance = Math.abs(top - window.scrollY)
            if (distance > 24) {
              if (reduceMotion) {
                window.scrollTo({ top, behavior: 'instant' })
                lastScrollEndRef.current = now
              } else {
                scrollRef.current = {
                  from: window.scrollY,
                  to: top,
                  start: now,
                  duration: Math.min(650, 260 + distance * 0.2),
                }
              }
            } else {
              lastScrollEndRef.current = now
            }
          }
        }
      }
      // A step whose element is missing from the page must never trap the user: move on
      // (unless the step can do without it).
      if (def.target && !def.optional && !target && !paused) {
        const now = performance.now()
        if (!missingSinceRef.current) missingSinceRef.current = now
        else if (now - missingSinceRef.current > 1500) {
          missingSinceRef.current = 0
          useOnboardingStore.getState().next()
        }
      } else {
        missingSinceRef.current = 0
      }
      const measured: Measure = {
        target,
        radius,
        vw: window.innerWidth,
        vh: window.innerHeight,
        paused,
      }
      setM((prev) => (prev && sameMeasure(prev, measured) ? prev : measured))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [def.target, def.optional, def.fit, reduceMotion])

  // The floating header keeps its menu closed. Steps about it ask for it to be held open, so the
  // controls can be seen and outlined.
  useEffect(() => {
    if (def.id !== 'tools') return
    window.dispatchEvent(new CustomEvent(ONBOARDING_HEADER_FLOAT_EVENT, { detail: true }))
    return () => {
      window.dispatchEvent(new CustomEvent(ONBOARDING_HEADER_FLOAT_EVENT, { detail: false }))
    }
  }, [def.id])

  // Drop focus from whatever the previous step used, so the next step's shortcut reaches the
  // page instead of a button or card that still has focus.
  useEffect(() => {
    const el = document.activeElement
    if (!(el instanceof HTMLElement) || cardRef.current?.contains(el)) return
    // Focus that sits inside the new step's own element (a field being typed in) is kept.
    const hole = def.target ? document.querySelector(def.target) : null
    if (!hole?.contains(el)) el.blur()
  }, [step, def.target])

  // A click on the element the step asks for finishes it.
  useEffect(() => {
    const goal = def.goal
    if (goal?.kind !== 'click' || !goal.selector) return
    const selector = goal.selector
    // Pressing is enough: some controls (like tabs) react on pointer down, before any click.
    const onPress = (e: Event) => {
      if (e.target instanceof Element && e.target.closest(selector)) setClickedVisit(visit)
    }
    document.addEventListener('pointerdown', onPress, true)
    document.addEventListener('click', onPress, true)
    return () => {
      document.removeEventListener('pointerdown', onPress, true)
      document.removeEventListener('click', onPress, true)
    }
  }, [def, visit])

  // Lock: while the tour runs only the highlighted element and the tour itself work.
  const paused = m?.paused ?? false
  const allowedCodes = (def.allowKeys ?? []).map((a) => resolveShortcuts(shortcutBindings)[a])
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (paused) return
      const t = e.target instanceof Node ? e.target : null
      const hole = def.target ? document.querySelector(def.target) : null
      const inTarget = !def.inert && !!t && !!hole?.contains(t)
      const inControls = !!t && !!cardRef.current?.contains(t)
      const typing = isEditable(e.target) && inTarget

      if (e.key === 'Escape' && !typing) {
        e.preventDefault()
        e.stopPropagation()
        skip()
        return
      }
      const hasModifier = e.ctrlKey || e.metaKey || e.altKey
      // On the last step Enter finishes the tour (a focused card button handles its own Enter).
      if (isLast && e.key === 'Enter' && !hasModifier && !inControls) {
        e.preventDefault()
        e.stopPropagation()
        advance()
        return
      }
      if (!inTarget && !hasModifier && !isEditable(e.target)) {
        if (e.key === 'ArrowRight') {
          e.preventDefault()
          e.stopPropagation()
          // The last step only closes with Finish or Enter, never by an arrow key.
          if (!isLast) advance()
          return
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault()
          e.stopPropagation()
          if (!isFirst) back()
          return
        }
      }
      const decision = tourKeyDecision({
        code: e.code,
        key: e.key,
        hasModifier,
        inTarget,
        inControls,
        allowedCodes,
      })
      if (decision === 'block') {
        e.preventDefault()
        e.stopPropagation()
      } else if (
        def.goal?.kind === 'click' &&
        allowedCodes.includes(e.code) &&
        !inTarget &&
        !inControls
      ) {
        // The shortcut does what the click would do (for example N opens the add form).
        setClickedVisit(visit)
      }
    }
    // Capture phase on window: runs before the app's own shortcut handlers.
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
    // `allowedCodes` is rebuilt every render; its content only changes with the step/bindings.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def, step, visit, paused, advance, back, skip, isFirst, isLast, shortcutBindings])

  // Scrolling is part of the lock: wheel and touch scrolling work only inside the highlighted
  // element and inside the card.
  useEffect(() => {
    const guard = (e: Event) => {
      if (paused) return
      const t = e.target instanceof Node ? e.target : null
      const hole = def.target ? document.querySelector(def.target) : null
      if (t && (hole?.contains(t) || cardRef.current?.contains(t))) return
      e.preventDefault()
    }
    window.addEventListener('wheel', guard, { passive: false })
    window.addEventListener('touchmove', guard, { passive: false })
    return () => {
      window.removeEventListener('wheel', guard)
      window.removeEventListener('touchmove', guard)
    }
  }, [def.target, paused])

  const ready = m !== null
  const target = m?.target ?? null
  const pad = def.fit === 'controls' ? CONTROLS_PAD : SPOT_PAD
  // The outline keeps its true size; only the part that would leave the screen is cut.
  const hole = target
    ? (() => {
        const x0 = Math.max(0, target.x - pad)
        const y0 = Math.max(0, target.y - pad)
        const x1 = Math.min(m?.vw ?? 0, target.x + target.w + pad)
        const y1 = Math.min(m?.vh ?? 0, target.y + target.h + pad)
        return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) }
      })()
    : null
  const vw = m?.vw ?? 0
  const vh = m?.vh ?? 0
  // Four blockers around the hole (or one over everything) swallow every press outside it.
  const blockers: Box[] = hole
    ? [
        { x: 0, y: 0, w: vw, h: hole.y },
        { x: 0, y: hole.y + hole.h, w: vw, h: Math.max(0, vh - hole.y - hole.h) },
        { x: 0, y: hole.y, w: hole.x, h: hole.h },
        { x: hole.x + hole.w, y: hole.y, w: Math.max(0, vw - hole.x - hole.w), h: hole.h },
      ]
    : [{ x: 0, y: 0, w: vw, h: vh }]

  const spot = hole ?? { x: vw / 2, y: vh / 2, w: 0, h: 0 }
  // Steps without a task of their own are plain "Next" steps.
  const needsAction = !!def.goal && !achieved
  const primaryLabel = isLast ? 'Finish' : needsAction ? 'Skip step' : 'Next'

  return createPortal(
    <div
      className="pointer-events-none fixed inset-0 z-90"
      style={{ visibility: paused ? 'hidden' : 'visible' }}
    >
      {blockers.map((b, i) => (
        <div
          key={i}
          aria-hidden="true"
          className="pointer-events-auto absolute cursor-default"
          style={{ left: b.x, top: b.y, width: b.w, height: b.h }}
          // An inert step with nothing to point at (a collapsed header): any press continues.
          onPointerDown={def.inert && !hole ? () => setClickedVisit(visit) : undefined}
        />
      ))}

      {/* Dims everything but the highlighted element. Visual only. */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute top-0 left-0 shadow-[0_0_0_9999px_rgb(0_0_0/0.4)] transition-[transform,width,height,border-radius,opacity] duration-300 ease-out motion-reduce:transition-none ${
          hole ? 'ring-[1.5px] ring-primary/55' : ''
        } ${ready ? 'opacity-100' : 'opacity-0'}`}
        style={{
          width: spot.w,
          height: spot.h,
          // Follows the real corner radius of the element, so the outline hugs it.
          borderRadius: hole ? (m?.radius ?? 0) + pad : 0,
          transform: `translate3d(${spot.x}px, ${spot.y}px, 0)`,
        }}
      />

      {/* An inert step: a press anywhere on the highlighted area continues, and nothing under it
          receives the press, so no control of the page opens or runs. */}
      {def.inert && hole && (
        <div
          aria-hidden="true"
          className="pointer-events-auto absolute cursor-pointer"
          style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h }}
          onPointerDown={() => setClickedVisit(visit)}
        />
      )}

      {/* The tour card: words and controls together, the only clickable part of the tour. */}
      <div
        ref={cardRef}
        role="region"
        aria-label="Product tour"
        className={`pointer-events-auto absolute w-[min(22rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-border bg-card p-4 shadow-xl shadow-black/30 transition-[left,top,opacity] duration-300 ease-out motion-reduce:transition-none ${
          ready ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <ProgressLine step={step} />

        <div aria-live="polite" className="pb-3">
          <TipContent
            step={step}
            achieved={achieved}
            running={running}
            anywhere={!!def.optional && !m?.target}
          />
        </div>

        <div className="flex items-center justify-between gap-2">
          {isLast ? (
            samplesPresent ? (
              <button
                type="button"
                onClick={() => applySampleTasks(false)}
                className="cursor-pointer rounded-md px-1.5 py-1 text-[0.6875rem] text-muted-foreground underline underline-offset-4 transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:outline-none"
              >
                Remove the example tasks
              </button>
            ) : (
              <span />
            )
          ) : (
            <button
              type="button"
              onClick={skip}
              className="cursor-pointer rounded-md px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:outline-none"
            >
              Skip tour
            </button>
          )}
          <div className="flex items-center gap-1.5">
            {!isFirst && !isLast && (
              <Button
                variant="ghost"
                size="icon"
                onClick={back}
                aria-label="Previous step"
                className="size-7 text-muted-foreground"
              >
                <ChevronLeft className="size-4" aria-hidden="true" />
              </Button>
            )}
            <Button
              variant={needsAction && !isLast ? 'outline' : 'default'}
              size="sm"
              onClick={advance}
              className={`h-7 gap-1 pr-2 pl-3 text-xs ${
                needsAction && !isLast ? 'text-muted-foreground' : ''
              }`}
            >
              {isLast && <Check aria-hidden="true" />}
              {primaryLabel}
              {!isLast && <ChevronRight className="size-3.5" aria-hidden="true" />}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

// ═════════════════════════════════════════════════════════════════════════════
// Welcome
// ═════════════════════════════════════════════════════════════════════════════

const WELCOME_POINTS: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: ListPlus, title: 'Plan', text: 'Add a task and pick what to focus on.' },
  { icon: Play, title: 'Focus', text: 'Start a session with a single press.' },
  { icon: BarChart3, title: 'Review', text: 'See your progress, goals and achievements grow.' },
]

/**
 * The opening question. It greets the new user and asks whether they want a tour. Skipping ends
 * it for good; accepting moves on to the guided steps.
 */
function Welcome() {
  const begin = useOnboardingStore((s) => s.begin)
  const end = useOnboardingStore((s) => s.end)
  const taskCount = useStore((s) => s.tasks.length)
  const [wantSamples, setWantSamples] = useState(true)
  const dialogRef = useRef<HTMLDivElement>(null)
  const startRef = useRef<HTMLButtonElement>(null)
  const offerSamples = taskCount === 0

  const accept = useCallback(() => {
    if (offerSamples) applySampleTasks(wantSamples)
    begin()
  }, [offerSamples, wantSamples, begin])
  const skip = useCallback(() => end('skipped'), [end])

  useEffect(() => {
    startRef.current?.focus({ preventScroll: true })
    const onKeyDown = (e: KeyboardEvent) => {
      // Esc is "Skip for now" and Enter is "Take the tour", wherever the focus happens to be
      // (a focused Skip button keeps its own Enter).
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        skip()
        return
      }
      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const onSkip =
          document.activeElement instanceof HTMLElement &&
          document.activeElement.dataset.welcomeSkip !== undefined
        if (!onSkip) {
          e.preventDefault()
          e.stopPropagation()
          accept()
          return
        }
      }
      // Keep Tab inside the dialog.
      if (e.key !== 'Tab') return
      const items = dialogRef.current?.querySelectorAll<HTMLElement>('button')
      if (!items?.length) return
      const first = items[0]
      const last = items[items.length - 1]
      const edge = e.shiftKey ? first : last
      const outside = !dialogRef.current?.contains(document.activeElement)
      if (document.activeElement === edge || outside) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      }
    }
    // Nothing behind the question should scroll.
    const stop = (e: Event) => e.preventDefault()
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('wheel', stop, { passive: false })
    window.addEventListener('touchmove', stop, { passive: false })
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('wheel', stop)
      window.removeEventListener('touchmove', stop)
    }
  }, [skip, accept])

  return createPortal(
    <div className="fixed inset-0 z-90 flex items-center justify-center bg-black/50 p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-title"
        aria-describedby="welcome-body"
        className="animate-in fade-in-0 zoom-in-95 max-h-full w-[min(20rem,100%)] overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl shadow-black/50 duration-200 motion-reduce:animate-none"
      >
        <div className="flex flex-col items-center text-center">
          <Image
            src="/favicon.png"
            alt=""
            width={40}
            height={40}
            draggable={false}
            className="size-10 rounded-lg object-contain"
          />
          <h2
            id="welcome-title"
            className="mt-3 text-base leading-tight font-semibold text-foreground"
          >
            Welcome to PomodoroFlow
          </h2>
          <p id="welcome-body" className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            Want a one-minute tour? You will try the essentials yourself.
          </p>
        </div>

        <ul className="mt-4 grid grid-cols-3 gap-2">
          {WELCOME_POINTS.map(({ icon: Icon, title }) => (
            <li
              key={title}
              className="flex flex-col items-center gap-1 rounded-lg border border-border bg-secondary/40 py-2 text-[0.6875rem] font-medium text-muted-foreground"
            >
              <Icon className="size-3.5 text-primary" aria-hidden="true" />
              {title}
            </li>
          ))}
        </ul>

        {offerSamples && (
          <label className="mt-3 flex cursor-pointer items-center justify-between gap-3 text-xs text-muted-foreground">
            Add {SAMPLE_TASKS.length} example tasks
            <Switch
              checked={wantSamples}
              onCheckedChange={setWantSamples}
              aria-label="Add example tasks"
            />
          </label>
        )}

        <div className="mt-4 space-y-1.5">
          <Button ref={startRef} onClick={accept} size="sm" className="w-full">
            Take the tour
          </Button>
          <button
            type="button"
            onClick={skip}
            data-welcome-skip
            className="w-full cursor-pointer rounded-md py-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:outline-none"
          >
            Skip for now
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** Mount once in the dashboard. Renders nothing until the tour runs. */
export function Onboarding() {
  const running = useOnboardingStore((s) => s.running)
  const phase = useOnboardingStore((s) => s.phase)
  useOnboardingAutoStart()
  if (!running) return null
  return phase === 'welcome' ? <Welcome /> : <Tour />
}
