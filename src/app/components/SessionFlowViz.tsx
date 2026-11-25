import { useShallow } from 'zustand/react/shallow'
import { useStore } from '../store/useStore'
import { Coffee, Activity, Check, Clock } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip'

type StepStatus = 'done' | 'active' | 'upcoming'

const STATUS_STYLES: Record<StepStatus, { label: string; className: string }> = {
  done: {
    label: 'Completed',
    className: 'bg-emerald-500/15 text-emerald-500',
  },
  active: {
    label: 'In progress',
    className: 'bg-primary/15 text-primary',
  },
  upcoming: {
    label: 'Upcoming',
    className: 'bg-secondary text-muted-foreground',
  },
}

function StepTooltip({
  title,
  subtitle,
  status,
  isRunning,
}: {
  title: string
  subtitle: string
  status: StepStatus
  isRunning: boolean
}) {
  const s = STATUS_STYLES[status]

  return (
    <div className="min-w-33 space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <span style={{ fontSize: '0.78rem', fontWeight: 600 }}>{title}</span>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 ${s.className}`}
          style={{ fontSize: '0.62rem', fontWeight: 600 }}
        >
          {status === 'done' && <Check className="h-2.5 w-2.5" />}
          {status === 'active' && (
            <span className="relative flex h-1.5 w-1.5">
              {isRunning && (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
              )}
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-primary" />
            </span>
          )}
          {s.label}
        </span>
      </div>
      <div
        className="flex items-center gap-1 text-muted-foreground"
        style={{ fontSize: '0.68rem' }}
      >
        <Clock className="h-2.5 w-2.5" />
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

  const cyclePosition = sessionCount % 4
  const currentPomodoro = cyclePosition + (mode === 'pomodoro' ? 1 : 0)

  const steps = [
    { id: 1, label: '1', type: 'pomodoro' as const },
    { id: 2, label: '2', type: 'pomodoro' as const },
    { id: 3, label: '3', type: 'pomodoro' as const },
    { id: 4, label: '4', type: 'pomodoro' as const },
    { id: 5, label: 'Break', type: 'break' as const },
  ]

  const completedRatio = cyclePosition / 4

  return (
    <TooltipProvider delayDuration={150} skipDelayDuration={300}>
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5 text-primary" />
            <p className="text-foreground" style={{ fontSize: '0.78rem', fontWeight: 600 }}>
              Session Flow
            </p>
          </div>
          <span
            className="text-muted-foreground tabular-nums"
            style={{ fontSize: '0.7rem', fontWeight: 500 }}
          >
            {cyclePosition}/4 cycle
          </span>
        </div>

        <div className="relative">
          <div className="absolute left-3.5 right-3.5 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-secondary" />
          <div
            className="absolute left-3.5 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-linear-to-r from-primary/70 to-primary transition-all duration-500"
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

              const title = isBreak ? 'Long Break' : `Pomodoro ${step.id}`
              const subtitle = isBreak
                ? 'After 4 focus sessions'
                : `Session ${step.id} of 4 · Focus time`

              return (
                <Tooltip key={step.id}>
                  <TooltipTrigger asChild>
                    <div
                      className={`relative flex h-7 w-7 cursor-default items-center justify-center rounded-full border-2 transition-all duration-300 hover:scale-110 ${
                        isCompleted
                          ? 'border-primary bg-primary text-white shadow-[0_0_0_3px_rgba(249,115,22,0.12)]'
                          : isActive
                            ? `border-primary bg-background text-primary ${isRunning ? 'shadow-[0_0_14px_rgba(249,115,22,0.45)]' : ''}`
                            : 'border-border bg-card text-muted-foreground/60'
                      }`}
                      style={{ fontSize: '0.7rem', fontWeight: 700 }}
                    >
                      {isBreak ? <Coffee className="h-3 w-3" /> : step.label}
                      {isActive && isRunning && (
                        <span className="absolute -inset-1 rounded-full border border-primary/40 animate-ping" />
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
