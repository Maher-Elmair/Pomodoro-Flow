import { useEffect, useState, type CSSProperties } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Play, Pause, RotateCcw, Maximize2, Flame } from 'lucide-react'
import { motion } from 'motion/react'
import { Button } from '../ui/button'
import { Tooltip, TooltipContent, TooltipHotkey, TooltipTrigger } from '../ui/tooltip'
import { useStore } from '../../stores/useStore'
import { useRemaining } from '../../hooks/useRemaining'
import { useStreak } from '../../hooks/useStreak'
import { useTodayStats } from '../../hooks/useTodayStats'
import { CYCLE_LENGTH, MODE_COLORS, getRingColor } from './timer-constants'

// ═════════════════════════════════════════════════════════════════════════════
// Constants
// ═════════════════════════════════════════════════════════════════════════════

const RADIUS = 108
const CIRCUMFERENCE = 2 * Math.PI * RADIUS
const CENTER = 128 // the SVG viewBox is 256 x 256

const MODES = ['pomodoro', 'shortBreak', 'longBreak'] as const

const MODE_LABELS = {
  pomodoro: 'Focus',
  shortBreak: 'Short Break',
  longBreak: 'Long Break',
}

// Used on narrow cards, where the full labels would not fit in the tab bar.
const MODE_SHORT_LABELS = {
  pomodoro: 'Focus',
  shortBreak: 'Short',
  longBreak: 'Long',
}

const MONO_FONT = { fontFamily: "'JetBrains Mono', monospace" } as const

// Hard limits so a long title can never stretch the pill or the tooltip.
const PILL_MAX_CHARS = 22

const TOOLTIP_MAX_CHARS = 48

const truncateText = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * The arc and the dot at its head.
 *
 * The store only changes once per second, and a CSS transition between those steps
 * (0.9s) always ends a little early, which looks like "move, stop, move". Instead,
 * while the timer runs, progress is recomputed on every animation frame from the
 * wall-clock end time, so the arc moves continuously. Only this small component
 * re-renders on each frame. When the timer is not running, the static value is used.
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

      {/* Dot at the head of the arc. Hidden when the ring is full or empty, where it would
          sit on the start point. */}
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

/**
 * Everything here adapts to the card's own width (container queries), not the viewport.
 *
 * Style: a thin ring, no ticks, glow or knob, light digits and a flat Start button.
 *
 * Card width (root container):
 *   - the ring grows from 240px to 320px,
 *   - the mode tabs switch to short labels,
 *   - below 15rem the controls wrap: Reset + Focus on top, Start/Pause below,
 *     and below 12rem Start/Pause becomes a round icon-only button,
 *   - the "next break" hint disappears on very small cards.
 *
 * Ring width (the ring is its own container), so nothing can leave the circle:
 *   - digits scale with the ring (cqw units),
 *   - the mode label disappears first, then the task pill, leaving only the digits.
 *
 * The color of the current mode is exposed as `--mode-color`, so anything inside the
 * card (task pill, hover states) follows the selected tab without extra props.
 */
export function PomodoroTimer() {
  const {
    mode,
    isRunning,
    sessionCount,
    settings,
    setMode,
    requestStart,
    resetTimer,
    setFocusMode,
    activeTaskTitle,
    endsAt,
  } = useStore(
    useShallow((s) => ({
      mode: s.mode,
      isRunning: s.isRunning,
      sessionCount: s.sessionCount,
      settings: s.settings,
      setMode: s.setMode,
      requestStart: s.requestStart,
      resetTimer: s.resetTimer,
      setFocusMode: s.setFocusMode,
      // Only the title is selected, so editing other tasks does not re-render the timer.
      activeTaskTitle: s.tasks.find((t) => t.id === s.activeTaskId)?.title,
      endsAt: s.endsAt,
    })),
  )

  const timeLeft = useRemaining()
  const streak = useStreak()
  const { sessions: todaySessions } = useTodayStats()

  const totalTime = {
    pomodoro: settings.pomodoroDuration * 60,
    shortBreak: settings.shortBreakDuration * 60,
    longBreak: settings.longBreakDuration * 60,
  }[mode]

  const progress = Math.min(1, Math.max(0, timeLeft / Math.max(1, totalTime, timeLeft)))
  const minutes = Math.floor(timeLeft / 60)
    .toString()
    .padStart(2, '0')
  const seconds = (timeLeft % 60).toString().padStart(2, '0')
  const modeColor = MODE_COLORS[mode]

  const isPaused = !isRunning && timeLeft < totalTime
  const cyclePos = sessionCount % CYCLE_LENGTH
  const nextBreakIn = CYCLE_LENGTH - cyclePos
  const isLongBreakNext = cyclePos === CYCLE_LENGTH - 1
  const nextBreakLabel =
    nextBreakIn === 1
      ? `${isLongBreakNext ? 'Long' : 'Short'} break next`
      : `${nextBreakIn} until ${isLongBreakNext ? 'long' : 'short'} break`

  return (
    <div
      className="@container flex w-full flex-col items-center gap-4 py-4"
      style={{ '--mode-color': modeColor } as CSSProperties}
    >
      {/* Streak badge */}
      {streak > 0 && (
        <div className="flex items-center gap-1.5 rounded-full border border-orange-500/25 bg-orange-500/10 px-3 py-1">
          <Flame className="size-3.5 text-orange-400" aria-hidden="true" />
          <span className="text-xs font-semibold text-orange-400">{streak} Day Streak</span>
        </div>
      )}

      {/* Mode tabs: equal-width segmented control with a sliding highlight. */}
      <div
        role="group"
        aria-label="Timer mode"
        className="flex w-full max-w-sm gap-1 rounded-xl bg-secondary p-1"
      >
        {MODES.map((m) => {
          const active = mode === m
          return (
            <button
              key={m}
              type="button"
              aria-pressed={active}
              onClick={() => setMode(m)}
              className={`relative min-w-0 flex-1 cursor-pointer rounded-lg px-2 py-1.5 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-(--mode-color)/50 focus-visible:outline-none @[22rem]:px-3 @[22rem]:text-sm ${
                active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="timer-mode-pill"
                  className="absolute inset-0 rounded-lg bg-card shadow-sm"
                  transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                />
              )}
              <span className="relative block truncate">
                <span className="@[22rem]:hidden">{MODE_SHORT_LABELS[m]}</span>
                <span className="hidden @[22rem]:inline">{MODE_LABELS[m]}</span>
              </span>
            </button>
          )
        })}
      </div>

      {/* Timer ring. It is itself a container, so the text inside scales with the ring. */}
      <div className="@container relative aspect-square w-full max-w-60 select-none @[20rem]:max-w-64 @[32rem]:max-w-72 @[48rem]:max-w-80">
        <svg viewBox="0 0 256 256" className="size-full" aria-hidden="true">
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

          {/* `key={mode}` remounts the arc on a tab switch, so the new tab shows its own
              state at once instead of sweeping from the previous tab's value. */}
          <RingProgress
            key={mode}
            color={modeColor}
            progress={progress}
            running={isRunning}
            endsAt={endsAt}
            totalTime={totalTime}
          />
        </svg>

        {/*
          Time display. `role="timer"` is not announced every second (aria-live is off).
          It is clipped to the circle and padded on the sides, and the extras disappear as
          the ring gets smaller, so nothing can ever stick out of the ring:
            ring >= 8rem   mode label   >= 11rem   task pill
          (`@[..]` here refers to the ring, which is the nearest container.)
        */}
        <div
          role="timer"
          aria-label={`${MODE_LABELS[mode]}, ${minutes} minutes ${seconds} seconds remaining`}
          className="absolute inset-0 flex min-w-0 flex-col items-center justify-center gap-[1.5cqw] overflow-hidden rounded-full px-[14%]"
        >
          <span
            aria-hidden="true"
            className="max-w-full text-[clamp(1rem,21cqw,4.25rem)] font-extralight leading-none tabular-nums text-foreground"
            style={MONO_FONT}
          >
            {minutes}
            <span className={isRunning ? 'motion-safe:animate-pulse' : undefined}>:</span>
            {seconds}
          </span>
          <span className="hidden max-w-full truncate text-[clamp(0.5rem,5.5cqw,0.8rem)] leading-tight tracking-wide text-muted-foreground/80 @[8rem]:block">
            {MODE_LABELS[mode]}
            {isPaused && ' · Paused'}
          </span>
          {activeTaskTitle && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="hidden max-w-[88%] cursor-default rounded-xl bg-(--mode-color)/12 px-[3.5cqw] py-[1cqw] text-center text-[clamp(0.5rem,4cqw,0.7rem)] leading-snug text-(--mode-color) line-clamp-2 wrap-break-word @[11rem]:block">
                  {truncateText(activeTaskTitle, PILL_MAX_CHARS)}
                </span>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                <div className="flex items-start gap-2">
                  <span
                    aria-hidden="true"
                    className="mt-1 size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: modeColor }}
                  />
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-[0.65rem] text-muted-foreground">Active task</p>
                    <p className="line-clamp-2 wrap-break-word text-xs font-medium leading-snug">
                      {truncateText(activeTaskTitle, TOOLTIP_MAX_CHARS)}
                    </p>
                  </div>
                </div>
              </TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>

      {/*
        Controls. On normal cards: Reset, Start/Pause, Focus in one row.
        Below 15rem the row wraps: Reset + Focus on top, Start/Pause on its own line below.
        Each button sits in its own wrapper, so the ordering does not depend on how `Tip`
        renders its children.
      */}
      <div className="flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-3 @[20rem]:gap-x-3">
        <div className="flex">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Reset timer"
                onClick={resetTimer}
                className="size-9 shrink-0 cursor-pointer rounded-full text-muted-foreground transition-colors hover:bg-(--mode-color)/10 hover:text-(--mode-color) @[20rem]:size-10"
              >
                <RotateCcw className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              Reset timer <TooltipHotkey>R</TooltipHotkey>
            </TooltipContent>
          </Tooltip>
        </div>

        <div className="order-last flex basis-full justify-center @[15rem]:order-0 @[15rem]:basis-auto">
          <Tooltip>
            <TooltipTrigger asChild>
              {/* min-w keeps the button the same width when the label switches Start <-> Pause. */}
              <Button
                size="lg"
                aria-label={isRunning ? 'Pause' : 'Start'}
                onClick={requestStart}
                className="h-11 w-11 shrink-0 cursor-pointer rounded-full px-0 text-primary-foreground transition-[filter,transform] hover:brightness-110 active:scale-95 motion-reduce:transition-none @[12rem]:w-auto @[12rem]:min-w-32 @[12rem]:px-6 @[20rem]:h-12"
                style={{ backgroundColor: modeColor }}
              >
                {isRunning ? (
                  <>
                    <Pause className="size-4 @[12rem]:mr-2" />
                    <span className="hidden @[12rem]:inline">Pause</span>
                  </>
                ) : (
                  <>
                    <Play className="size-4 @[12rem]:mr-2" />
                    <span className="hidden @[12rem]:inline">Start</span>
                  </>
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {isRunning ? 'Pause' : 'Start'} <TooltipHotkey>Space</TooltipHotkey>
            </TooltipContent>
          </Tooltip>
        </div>

        <div className="flex">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Focus mode"
                onClick={() => setFocusMode(true)}
                className="size-9 shrink-0 cursor-pointer rounded-full text-muted-foreground transition-colors hover:bg-(--mode-color)/10 hover:text-(--mode-color) @[20rem]:size-10"
              >
                <Maximize2 className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              Focus mode <TooltipHotkey>F</TooltipHotkey>
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Session dots + next break hint */}
      <div className="flex max-w-full flex-col items-center gap-1.5">
        <div
          role="img"
          aria-label={`${cyclePos} of ${CYCLE_LENGTH} sessions done before the long break`}
          className="flex items-center gap-1.5"
        >
          {Array.from({ length: CYCLE_LENGTH }, (_, i) => {
            const done = i < cyclePos
            // The session being worked on right now pulses softly.
            const current = i === cyclePos && isRunning && mode === 'pomodoro'
            return (
              <motion.div
                key={i}
                whileHover={{ scale: 1.4 }}
                transition={{ type: 'spring', stiffness: 400, damping: 18 }}
                className={`size-2 rounded-full transition-colors duration-300 ${
                  current ? 'bg-primary/50 motion-safe:animate-pulse' : ''
                }`}
                style={{
                  backgroundColor: current
                    ? undefined
                    : done
                      ? 'var(--color-primary)'
                      : 'var(--color-secondary)',
                }}
              />
            )
          })}
        </div>
        <span className="text-balance text-center text-xs text-muted-foreground">
          {plural(todaySessions, 'session')} today
          {/* Hidden on very small cards, where only the session count is kept. */}
          <span className="hidden @[18rem]:inline"> · {nextBreakLabel}</span>
        </span>
      </div>
    </div>
  )
}
