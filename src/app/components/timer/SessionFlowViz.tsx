import type { CSSProperties } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Coffee, Activity, Check, Clock } from 'lucide-react'
import { useStore } from '../../stores/useStore'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'
import { CYCLE_LENGTH, MODE_COLORS, withAlpha } from './timer-constants'

type StepStatus = 'done' | 'active' | 'upcoming'

// Completed steps are always focus sessions, so they keep the focus color.
const FOCUS_COLOR = MODE_COLORS.pomodoro

const STATUS_STYLES: Record<StepStatus, { label: string; className: string }> = {
  done: { label: 'Completed', className: 'bg-emerald-500/15 text-emerald-500' },
  // The active color follows the current mode, so it is applied inline (see StepTooltip).
  active: { label: 'In progress', className: '' },
  upcoming: { label: 'Upcoming', className: 'bg-secondary text-muted-foreground' },
}

function StepTooltip({
  title,
  subtitle,
  status,
  isRunning,
  accent,
}: {
  title: string
  subtitle: string
  status: StepStatus
  isRunning: boolean
  /** Color of the current mode (the tooltip lives in a portal, so no CSS variables here). */
  accent: string
}) {
  const s = STATUS_STYLES[status]
  const chipStyle: CSSProperties | undefined =
    status === 'active' ? { color: accent, backgroundColor: withAlpha(accent, 15) } : undefined

  return (
    <div className="min-w-33 space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[0.78rem] font-semibold">{title}</span>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[0.62rem] font-semibold ${s.className}`}
          style={chipStyle}
        >
          {status === 'done' && <Check className="size-2.5" />}
          {status === 'active' && (
            <span className="relative flex size-1.5">
              {isRunning && (
                <span
                  className="absolute inline-flex size-full rounded-full opacity-75 motion-safe:animate-ping"
                  style={{ backgroundColor: accent }}
                />
              )}
              <span
                className="relative inline-flex size-1.5 rounded-full"
                style={{ backgroundColor: accent }}
              />
            </span>
          )}
          {s.label}
        </span>
      </div>
      <div className="flex items-center gap-1 text-[0.68rem] text-muted-foreground">
        <Clock className="size-2.5" />
        {subtitle}
      </div>
    </div>
  )
}

export function SessionFlowViz() {
  const { sessionCount, mode, isRunning } = useStore(
    useShallow((s) => ({
      sessionCount: s.sessionCount,
      mode: s.mode,
      isRunning: s.isRunning,
    })),
  )

  const cyclePosition = sessionCount % CYCLE_LENGTH
  const currentPomodoro = cyclePosition + (mode === 'pomodoro' ? 1 : 0)
  const isShortBreak = mode === 'shortBreak'

  // The one numbered step that stays visible on very small cards: the current session
  // while focusing, or the last finished one (at least 1) while on a break.
  const anchorId = mode === 'pomodoro' ? currentPomodoro : Math.max(cyclePosition, 1)

  // The active step (focus number or break) takes the color of the current mode.
  const accent = MODE_COLORS[mode]

  const steps = [
    { id: 1, label: '1', type: 'pomodoro' as const },
    { id: 2, label: '2', type: 'pomodoro' as const },
    { id: 3, label: '3', type: 'pomodoro' as const },
    { id: 4, label: '4', type: 'pomodoro' as const },
    { id: 5, label: 'Break', type: 'break' as const },
  ]

  const completedRatio = cyclePosition / CYCLE_LENGTH

  return (
    <TooltipProvider delayDuration={150} skipDelayDuration={300}>
      {/* Only `transform` animates on the nodes: colors switch instantly with the tab, so they
          change together with the timer card instead of fading late. */}
      {/*
        @container: on very small cards (< 18rem) only two circles remain, pushed to the
        two edges of the card and joined by the same track line as on large cards:
        the "anchor" step (the current one, with its number) on one side and the break
        step (with its icon) on the other.
      */}
      <div className="@container w-full space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <Activity className="size-3.5 shrink-0 text-primary" />
            <p className="truncate text-[0.78rem] font-semibold text-foreground">Session Flow</p>
          </div>
          <span className="shrink-0 text-[0.7rem] font-medium tabular-nums text-muted-foreground">
            {cyclePosition}/{CYCLE_LENGTH} cycle
          </span>
        </div>

        <div className="relative">
          <div className="absolute left-3.5 right-3.5 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-secondary" />
          <div
            className="absolute left-3.5 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-linear-to-r from-primary/70 to-primary transition-all duration-500 motion-reduce:transition-none"
            style={{ width: `calc((100% - 1.75rem) * ${completedRatio})` }}
          />

          <div className="relative flex items-center justify-between">
            {steps.map((step) => {
              const isBreak = step.type === 'break'
              const isCompleted = !isBreak && step.id <= cyclePosition
              const isActive = !isBreak
                ? mode === 'pomodoro' && step.id === currentPomodoro
                : mode !== 'pomodoro'

              const status: StepStatus = isCompleted ? 'done' : isActive ? 'active' : 'upcoming'

              // While a break is running, the break step shows which break it is.
              const title = isBreak
                ? isShortBreak
                  ? 'Short Break'
                  : 'Long Break'
                : `Pomodoro ${step.id}`
              const subtitle = isBreak
                ? isShortBreak
                  ? 'Quick rest between sessions'
                  : `After ${CYCLE_LENGTH} focus sessions`
                : `Session ${step.id} of ${CYCLE_LENGTH} · Focus time`

              // Very small cards keep only the anchor step and the break step.
              const visibility = isBreak || step.id === anchorId ? 'flex' : 'hidden @[18rem]:flex'
              const nodeClass = isCompleted
                ? 'text-white'
                : isActive
                  ? 'bg-background'
                  : 'border-border bg-card text-muted-foreground/60'
              const nodeStyle: CSSProperties | undefined = isCompleted
                ? {
                    borderColor: FOCUS_COLOR,
                    backgroundColor: FOCUS_COLOR,
                    boxShadow: `0 0 0 3px ${withAlpha(FOCUS_COLOR, 12)}`,
                  }
                : isActive
                  ? {
                      borderColor: accent,
                      color: accent,
                      boxShadow: isRunning ? `0 0 14px ${withAlpha(accent, 45)}` : undefined,
                    }
                  : undefined

              return (
                <Tooltip key={step.id}>
                  <TooltipTrigger asChild>
                    <div
                      role="img"
                      aria-label={`${title}: ${STATUS_STYLES[status].label}`}
                      className={`relative ${visibility} size-7 cursor-default items-center justify-center rounded-full border-2 text-[0.7rem] font-bold transition-transform hover:scale-110 motion-reduce:transition-none ${nodeClass}`}
                      style={nodeStyle}
                    >
                      {isBreak ? <Coffee className="size-3" /> : step.label}
                      {isActive && isRunning && (
                        <span
                          className="absolute -inset-1 rounded-full border motion-safe:animate-ping"
                          style={{ borderColor: withAlpha(accent, 40) }}
                        />
                      )}
                    </div>
                  </TooltipTrigger>
                  <TooltipContent
                    side="top"
                    sideOffset={10}
                    className="rounded-lg border border-border bg-popover px-3 py-2 text-popover-foreground shadow-lg"
                  >
                    <StepTooltip
                      title={title}
                      subtitle={subtitle}
                      status={status}
                      isRunning={isRunning}
                      accent={accent}
                    />
                  </TooltipContent>
                </Tooltip>
              )
            })}
          </div>
        </div>
      </div>
    </TooltipProvider>
  )
}
