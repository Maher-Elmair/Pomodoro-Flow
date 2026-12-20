import { useShallow } from 'zustand/react/shallow'
import { useEffect, useState } from 'react'
import { X, Play, Pause, RotateCcw } from 'lucide-react'
import { Button } from './ui/button'
import { resolveShortcuts } from '../domain/shortcuts/shortcuts'
import { useStore } from '../stores/useStore'
import { motion, AnimatePresence, useReducedMotion } from 'motion/react'
import { Tooltip, TooltipContent, TooltipHotkey, TooltipTrigger } from './ui/tooltip'
import { useRemaining } from '../hooks/useRemaining'
import { useTodayStats } from '../hooks/useTodayStats'
// NOTE: adjust this path to wherever timer-constants.ts lives (same file PomodoroTimer.tsx imports from).
import { CYCLE_LENGTH, MODE_COLORS, getRingColor } from './timer/timer-constants'

// Timer state is fully managed by TimerController — this component only reads/displays it.

// ═════════════════════════════════════════════════════════════════════════════
// Constants
// ═════════════════════════════════════════════════════════════════════════════

const MODES = ['pomodoro', 'shortBreak', 'longBreak'] as const
const MODE_LABELS = { pomodoro: 'Focus', shortBreak: 'Short Break', longBreak: 'Long Break' }
const MODE_SHORT_LABELS = { pomodoro: 'Focus', shortBreak: 'Short', longBreak: 'Long' }

const RADIUS = 108
const CIRCUMFERENCE = 2 * Math.PI * RADIUS
const CENTER = 128 // the SVG viewBox is 256 x 256

// Transparent version of ANY css color (hex, rgb, hsl, oklch, var(...)).
// Never append hex alpha like `${color}22` — it silently breaks for non-hex colors.
const alpha = (color: string, percent: number) =>
  `color-mix(in oklab, ${color} ${percent}%, transparent)`

// Static — computed once instead of on every render.
const TICKS = Array.from({ length: 60 }, (_, i) => {
  const angle = (i / 60) * Math.PI * 2 - Math.PI / 2
  const major = i % 5 === 0
  const r1 = RADIUS + 9
  const r2 = RADIUS + (major ? 17 : 13)
  return {
    i,
    major,
    x1: CENTER + Math.cos(angle) * r1,
    y1: CENTER + Math.sin(angle) * r1,
    x2: CENTER + Math.cos(angle) * r2,
    y2: CENTER + Math.sin(angle) * r2,
  }
})

// "KeyR" -> "R", "Digit1" -> "1", "Space" -> "Space"
const keyLabel = (code: string) => code.replace(/^(Key|Digit)/, '')

const isTypingTarget = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (t.isContentEditable ||
    t.tagName === 'INPUT' ||
    t.tagName === 'TEXTAREA' ||
    t.tagName === 'SELECT')

const formatTime = (totalSeconds: number) => ({
  m: Math.floor(totalSeconds / 60)
    .toString()
    .padStart(2, '0'),
  s: (totalSeconds % 60).toString().padStart(2, '0'),
})

// ═════════════════════════════════════════════════════════════════════════════
// Ring — same arc + head dot + time-based color as PomodoroTimer
// ═════════════════════════════════════════════════════════════════════════════

/**
 * While the timer runs, progress is recomputed on every animation frame from the wall-clock
 * end time, so the arc moves continuously (the store only ticks once per second).
 * Only this small component re-renders per frame. `getRingColor` shifts the color as time runs out.
 */
function RingProgress({
  color,
  progress,
  running,
  endsAt,
  totalTime,
}: {
  color: string
  progress: number
  running: boolean
  endsAt: number | null | undefined
  totalTime: number
}) {
  const [live, setLive] = useState<number | null>(null)

  useEffect(() => {
    if (!running || !endsAt) return
    let frame = 0
    const tick = () => {
      const remaining = Math.max(0, (endsAt - Date.now()) / 1000)
      // Quantised to 0.1% of the ring (well under one pixel). React bails out when the
      // value is unchanged, so a long session re-renders about once per second instead of
      // on every animation frame.
      setLive(Math.round(Math.min(1, remaining / Math.max(1, totalTime)) * 1000) / 1000)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [running, endsAt, totalTime])

  const p = running && endsAt && live !== null ? live : progress
  const ringColor = getRingColor(color, p)

  return (
    <>
      {/* Progress arc */}
      <circle
        cx={CENTER}
        cy={CENTER}
        r={RADIUS}
        fill="none"
        stroke={ringColor}
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray={CIRCUMFERENCE}
        strokeDashoffset={CIRCUMFERENCE * (1 - p)}
        transform={`rotate(-90 ${CENTER} ${CENTER})`}
        className="motion-reduce:transition-none!"
        style={{ transition: 'stroke 0.3s ease' }}
      />

      {/* Dot at the head of the arc. Hidden when the ring is full or empty. */}
      <g
        style={{
          transform: `rotate(${p * 360}deg)`,
          transformOrigin: `${CENTER}px ${CENTER}px`,
          opacity: p > 0 && p < 1 ? 1 : 0,
        }}
      >
        <circle
          cx={CENTER}
          cy={CENTER - RADIUS}
          r="7"
          stroke="var(--color-background)"
          strokeWidth="2.5"
          style={{ fill: ringColor, transition: 'fill 0.3s ease' }}
        />
      </g>
    </>
  )
}

// ═════════════════════════════════════════════════════════════════════════════
// Focus mode
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Never scrolls — on any screen. The overlay is exactly the viewport (`overflow-hidden`) and the
 * layout is built so everything fits inside it:
 *
 *  - The ring takes whatever space is left after the tabs / controls / sessions, and is sized by
 *    `min(width, height)` of that space (container units), so it shrinks on short screens
 *    instead of pushing content out.
 *  - Short landscape screens (phones on their side) switch to two columns: ring | controls.
 *  - Tabs, controls and the text inside the ring adapt to *their own* width (container
 *    queries), so a 280px phone and a 4K monitor both look right.
 *  - Hierarchy inside the ring: digits first, then mode label, elapsed, and the task pill,
 *    each dropping out as the ring gets smaller. Nothing can be bigger than the timer.
 */
export function FocusMode() {
  const {
    isFocusMode,
    setFocusMode,
    mode,
    isRunning,
    sessionCount,
    settings,
    requestStart,
    resetTimer,
    setMode,
    activeTaskTitle,
    endsAt,
  } = useStore(
    useShallow((s) => ({
      isFocusMode: s.isFocusMode,
      setFocusMode: s.setFocusMode,
      mode: s.mode,
      isRunning: s.isRunning,
      sessionCount: s.sessionCount,
      settings: s.settings,
      requestStart: s.requestStart,
      resetTimer: s.resetTimer,
      setMode: s.setMode,
      // Only the title is selected, so editing other tasks does not re-render this screen.
      activeTaskTitle: s.tasks.find((t) => t.id === s.activeTaskId)?.title,
      endsAt: s.endsAt,
    })),
  )

  const reduceMotion = useReducedMotion()
  const timeLeft = useRemaining()
  const { sessions: todaySessions } = useTodayStats()
  const shortcuts = resolveShortcuts(settings.shortcuts)

  const totalTime = {
    pomodoro: settings.pomodoroDuration * 60,
    shortBreak: settings.shortBreakDuration * 60,
    longBreak: settings.longBreakDuration * 60,
  }[mode]

  const progress = Math.min(1, Math.max(0, timeLeft / Math.max(1, totalTime, timeLeft)))
  const { m: minutes, s: secs } = formatTime(timeLeft)
  const { m: elapsedMin, s: elapsedS } = formatTime(Math.max(0, totalTime - timeLeft))
  const percent = Math.round((1 - progress) * 100)
  const modeColor = MODE_COLORS[mode]
  const isPaused = !isRunning && timeLeft < totalTime
  const cyclePos = sessionCount % CYCLE_LENGTH
  const status = isRunning ? 'In session' : isPaused ? 'Paused' : 'Ready'

  const hints = [
    { key: keyLabel(shortcuts.startPause), label: 'Start / Pause' },
    { key: keyLabel(shortcuts.reset), label: 'Reset' },
    { key: 'Esc', label: 'Exit' },
  ]

  // Keyboard shortcuts + body scroll lock (only while focus mode is open)
  useEffect(() => {
    if (!isFocusMode) return

    // Lock page scroll on <html> AND <body>, and drop any reserved scrollbar gutter.
    // Otherwise a page scrollbar/gutter stays visible next to the fixed overlay (a light strip in light mode).
    const html = document.documentElement
    const prevHtmlOverflow = html.style.overflow
    const prevGutter = html.style.getPropertyValue('scrollbar-gutter')
    const prevBodyOverflow = document.body.style.overflow
    html.style.overflow = 'hidden'
    html.style.setProperty('scrollbar-gutter', 'auto')
    document.body.style.overflow = 'hidden'

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
      const map = resolveShortcuts(useStore.getState().settings.shortcuts)
      if (e.code === map.startPause) {
        e.preventDefault()
        requestStart()
      } else if (e.code === map.reset) resetTimer()
      else if (e.code === 'Escape' || e.code === map.focusMode) setFocusMode(false)
    }
    // Stops a focused <button> from also "clicking" on Space keyup (would toggle twice).
    const onKeyUp = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return
      if (e.code === resolveShortcuts(useStore.getState().settings.shortcuts).startPause)
        e.preventDefault()
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      html.style.overflow = prevHtmlOverflow
      if (prevGutter) html.style.setProperty('scrollbar-gutter', prevGutter)
      else html.style.removeProperty('scrollbar-gutter')
      document.body.style.overflow = prevBodyOverflow
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [isFocusMode, requestStart, resetTimer, setFocusMode])

  return (
    <AnimatePresence>
      {isFocusMode && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Focus mode"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-50 overflow-hidden overscroll-none bg-background text-foreground"
        >
          {/* Soft ambient glow */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background: `radial-gradient(55% 45% at 50% 38%, ${alpha(modeColor, 15)} 0%, transparent 70%)`,
            }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 opacity-50"
            style={{
              background:
                'radial-gradient(circle at 50% 50%, transparent 35%, rgba(0,0,0,0.55) 100%)',
            }}
          />

          <div className="relative z-10 flex h-full min-h-0 w-full flex-col">
            {/* Top bar */}
            <header className="flex shrink-0 items-center justify-between gap-3 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-7 sm:pt-5 [@media(orientation:landscape)_and_(max-height:480px)]:pt-2">
              <div className="flex items-center gap-2 rounded-full border border-border bg-card/60 px-3 py-1.5 text-[0.65rem] font-semibold uppercase tracking-[0.16em] backdrop-blur-md sm:gap-2.5 sm:px-3.5 sm:text-[0.7rem]">
                <motion.span
                  className="h-1.5 w-1.5 rounded-full"
                  animate={{
                    scale: isRunning && !reduceMotion ? [1, 1.6, 1] : 1,
                    opacity: isRunning && !reduceMotion ? [0.6, 1, 0.6] : 0.9,
                  }}
                  transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
                  style={{ backgroundColor: modeColor, boxShadow: `0 0 10px ${modeColor}` }}
                />
                <span className="hidden text-muted-foreground sm:inline">Focus Mode</span>
                <span className="text-foreground/70">
                  <span className="hidden sm:inline">· </span>
                  {status}
                </span>
              </div>

              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label="Exit focus mode"
                    onClick={() => setFocusMode(false)}
                    className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-border bg-card/70 text-muted-foreground shadow-sm backdrop-blur-md transition-all hover:scale-105 hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:w-9"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  Exit focus mode <TooltipHotkey>Esc</TooltipHotkey>
                </TooltipContent>
              </Tooltip>
            </header>

            {/*
              Main area. Portrait: tabs / ring / controls / sessions in one column (ring flexes).
              Short landscape: ring on the left, tabs + controls + sessions on the right.
              The right-hand group is `display: contents` in portrait so `order-*` can interleave
              its children with the ring.
            */}
            <motion.main
              initial={{ opacity: 0, y: 12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1], delay: 0.05 }}
              className="flex min-h-0 flex-1 flex-col items-center gap-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-2 sm:gap-5 sm:px-7 sm:pt-3 [@media(orientation:landscape)_and_(max-height:480px)]:flex-row [@media(orientation:landscape)_and_(max-height:480px)]:gap-6 [@media(orientation:landscape)_and_(max-height:480px)]:pt-1"
            >
              {/* Ring area: takes all the leftover space; the ring fits inside it (min of w/h). */}
              <div
                className="order-2 flex min-h-0 min-w-0 flex-1 items-center justify-center self-stretch [@media(orientation:landscape)_and_(max-height:480px)]:order-0"
                style={{ containerType: 'size' }}
              >
                <div
                  className="@container relative aspect-square select-none"
                  style={{ width: 'min(100cqw, 100cqh, 440px)' }}
                >
                  <svg viewBox="0 0 256 256" className="size-full" aria-hidden="true">
                    {/* tick marks (minor ticks hidden when the ring is small) */}
                    {TICKS.map((t) => (
                      <line
                        key={t.i}
                        x1={t.x1}
                        y1={t.y1}
                        x2={t.x2}
                        y2={t.y2}
                        stroke="currentColor"
                        className={
                          t.major
                            ? 'text-muted-foreground/50'
                            : 'text-muted-foreground/20 @max-[15rem]:hidden'
                        }
                        strokeWidth={t.major ? 1.6 : 1}
                        strokeLinecap="round"
                      />
                    ))}
                    {/* Track */}
                    <circle
                      cx={CENTER}
                      cy={CENTER}
                      r={RADIUS}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="5"
                      className="text-secondary"
                    />
                    {/* `key={mode}` remounts the arc on a tab switch so it doesn't sweep from the old value */}
                    <RingProgress
                      key={mode}
                      color={modeColor}
                      progress={progress}
                      running={isRunning}
                      endsAt={endsAt}
                      totalTime={totalTime}
                    />
                  </svg>

                  {/* Inner glow — subtle, static */}
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-[13%] rounded-full opacity-20 blur-3xl"
                    style={{ background: modeColor }}
                  />

                  {/* Time display — everything scales with the ring (cqw) and drops out as it shrinks */}
                  <div
                    role="timer"
                    aria-label={`${MODE_LABELS[mode]}, ${Number(minutes)} minutes ${Number(secs)} seconds remaining`}
                    className="absolute inset-0 flex min-w-0 flex-col items-center justify-center gap-[1.8cqw] px-[14%]"
                  >
                    <span
                      aria-hidden="true"
                      className="hidden text-[clamp(0.5rem,3cqw,0.8rem)] tabular-nums leading-none tracking-[0.24em] text-muted-foreground @[12rem]:block"
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {percent}%
                    </span>

                    <span
                      aria-hidden="true"
                      className="max-w-full text-[clamp(1.25rem,22cqw,6rem)] font-extralight leading-none tabular-nums text-foreground"
                      style={{
                        fontFamily: "'JetBrains Mono', monospace",
                        letterSpacing: '-0.05em',
                      }}
                    >
                      {minutes}
                      <span className={isRunning ? 'motion-safe:animate-pulse' : undefined}>:</span>
                      {secs}
                    </span>

                    <span className="hidden max-w-full truncate text-[clamp(0.5rem,3.2cqw,0.7rem)] uppercase leading-tight tracking-[0.18em] text-muted-foreground @[9rem]:block">
                      {MODE_LABELS[mode]}
                      <span className="hidden @[16rem]:inline">
                        {' '}
                        · {elapsedMin}:{elapsedS} elapsed
                      </span>
                    </span>

                    {activeTaskTitle && (
                      <div
                        className="hidden max-w-[60cqw] items-center gap-[clamp(0.3rem,1.8cqw,0.5rem)] rounded-full border px-[clamp(0.5rem,3.5cqw,0.75rem)] py-[clamp(0.15rem,1cqw,0.25rem)] @[11rem]:flex"
                        style={{
                          backgroundColor: alpha(modeColor, 12),
                          borderColor: alpha(modeColor, 28),
                        }}
                      >
                        <div
                          className="size-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: modeColor }}
                        />
                        <span className="min-w-0 truncate text-[clamp(0.55rem,3.6cqw,0.75rem)] font-medium leading-snug text-foreground">
                          {activeTaskTitle}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Right-hand group (landscape) / plain siblings of the ring (portrait) */}
              <div className="contents [@media(orientation:landscape)_and_(max-height:480px)]:flex [@media(orientation:landscape)_and_(max-height:480px)]:w-[min(20rem,42%)] [@media(orientation:landscape)_and_(max-height:480px)]:shrink-0 [@media(orientation:landscape)_and_(max-height:480px)]:flex-col [@media(orientation:landscape)_and_(max-height:480px)]:items-center [@media(orientation:landscape)_and_(max-height:480px)]:justify-center [@media(orientation:landscape)_and_(max-height:480px)]:gap-4">
                {/* Mode tabs: equal-width segments that never overflow; short labels on narrow widths */}
                <div className="@container order-1 w-full max-w-md [@media(orientation:landscape)_and_(max-height:480px)]:order-0">
                  <div
                    role="tablist"
                    aria-label="Timer mode"
                    className="flex w-full gap-1 rounded-full border border-border bg-card/60 p-1 shadow-lg backdrop-blur-md"
                  >
                    {MODES.map((m) => (
                      <button
                        key={m}
                        type="button"
                        role="tab"
                        aria-selected={mode === m}
                        onClick={() => setMode(m)}
                        className={`relative min-h-9 min-w-0 flex-1 cursor-pointer rounded-full px-2 py-1.5 text-xs font-semibold tracking-[0.02em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[22rem]:px-4 @[22rem]:text-[0.8125rem] @[30rem]:text-sm ${
                          mode === m
                            ? 'text-foreground'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {mode === m && (
                          <motion.span
                            layoutId="focus-mode-pill"
                            className="absolute inset-0 rounded-full"
                            style={{
                              backgroundColor: alpha(modeColor, 14),
                              border: `1px solid ${alpha(modeColor, 40)}`,
                            }}
                            transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                          />
                        )}
                        <span className="relative block truncate">
                          <span className="@[22rem]:hidden">{MODE_SHORT_LABELS[m]}</span>
                          <span className="hidden @[22rem]:inline">{MODE_LABELS[m]}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Controls — sized by their own width, so they can't leave the screen */}
                <div className="@container order-3 w-full [@media(orientation:landscape)_and_(max-height:480px)]:order-0">
                  <div className="flex items-center justify-center gap-2 @[20rem]:gap-4">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Reset timer"
                          onClick={resetTimer}
                          className="size-10 shrink-0 cursor-pointer rounded-full border border-border bg-card/50 text-muted-foreground backdrop-blur-md transition-all hover:bg-secondary hover:text-foreground @[28rem]:size-11"
                        >
                          <RotateCcw className="size-4 @[28rem]:size-5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        Reset timer
                        {keyLabel(shortcuts.reset) && (
                          <TooltipHotkey>{keyLabel(shortcuts.reset)}</TooltipHotkey>
                        )}
                      </TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.95 }}
                          whileHover={{ scale: 1.03 }}
                          onClick={requestStart}
                          aria-label={isRunning ? 'Pause timer' : 'Start timer'}
                          className="relative flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full p-0 text-sm font-semibold tracking-[0.02em] text-white transition-[filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background @[20rem]:h-12 @[20rem]:w-auto @[20rem]:min-w-36 @[20rem]:px-8 @[28rem]:h-14 @[28rem]:min-w-40 @[28rem]:px-10 @[28rem]:text-[0.9rem]"
                          style={{
                            backgroundColor: modeColor,
                            boxShadow: `0 10px 30px -12px ${modeColor}, inset 0 1px 0 rgba(255,255,255,0.18)`,
                          }}
                        >
                          {isRunning ? (
                            <>
                              <Pause className="size-5 @[20rem]:mr-2" fill="currentColor" />
                              <span className="hidden @[20rem]:inline">Pause</span>
                            </>
                          ) : (
                            <>
                              <Play className="size-5 @[20rem]:mr-2" fill="currentColor" />
                              <span className="hidden @[20rem]:inline">Start</span>
                            </>
                          )}
                        </motion.button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {isRunning ? 'Pause timer' : 'Start timer'}
                        {keyLabel(shortcuts.startPause) && (
                          <TooltipHotkey>{keyLabel(shortcuts.startPause)}</TooltipHotkey>
                        )}
                      </TooltipContent>
                    </Tooltip>

                    {/* Spacer keeps Start centered — dropped on very narrow screens to save room */}
                    <div
                      aria-hidden
                      className="hidden size-10 shrink-0 @[17rem]:block @[28rem]:size-11"
                    />
                  </div>
                </div>

                {/* Sessions today */}
                <div className="order-4 flex w-full min-w-0 max-w-full items-center justify-center gap-2 text-[0.7rem] sm:text-xs [@media(orientation:landscape)_and_(max-height:480px)]:order-0">
                  <div
                    role="img"
                    aria-label={`${cyclePos} of ${CYCLE_LENGTH} sessions done before the long break`}
                    className="flex shrink-0 items-center gap-1"
                  >
                    {Array.from({ length: CYCLE_LENGTH }, (_, i) => {
                      const filled = i < cyclePos
                      return (
                        <div
                          key={i}
                          className="h-1.5 w-1.5 rounded-full"
                          style={{
                            backgroundColor: filled ? modeColor : 'var(--color-secondary)',
                            boxShadow: filled ? `0 0 6px ${alpha(modeColor, 40)}` : undefined,
                          }}
                        />
                      )
                    })}
                  </div>
                  <span className="min-w-0 truncate text-muted-foreground">
                    <span className="font-semibold text-foreground">{todaySessions}</span> session
                    {todaySessions === 1 ? '' : 's'} today
                  </span>
                </div>
              </div>
            </motion.main>

            {/* Keyboard hints — only where there is a keyboard AND spare height; follows the user's shortcut settings */}
            <footer className="hidden shrink-0 items-center justify-center gap-5 pb-4 text-[0.65rem] text-muted-foreground/70 [@media(min-width:768px)_and_(min-height:640px)]:flex">
              {hints.map((h) => (
                <span key={h.label} className="flex items-center gap-1.5">
                  <kbd className="rounded border border-border/60 bg-card/40 px-1.5 py-0.5 font-mono text-[0.6rem] backdrop-blur-sm">
                    {h.key}
                  </kbd>
                  <span>{h.label}</span>
                </span>
              ))}
            </footer>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
