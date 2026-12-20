import { useShallow } from 'zustand/react/shallow'
import { useTooltipsEnabled } from './ui/tooltip'
import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type MouseEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  Award,
  Flame,
  Zap,
  Star,
  Trophy,
  Timer,
  Target,
  TrendingUp,
  Lock,
  Check,
  Medal,
  Gem,
  Crown,
  Sparkles,
  Rocket,
  Mountain,
  Clock,
  Hourglass,
  Brain,
  CalendarCheck,
  Calendar,
  Shield,
} from 'lucide-react'
import { useStore } from '../stores/useStore'
import { ScrollArea } from './ui/scroll-area'
import { playUiSound } from '../lib/sounds'
import { useStreak } from '../hooks/useStreak'
import { useTodayStats } from '../hooks/useTodayStats'

interface Achievement {
  id: string
  icon: ComponentType<{ className?: string }>
  label: string
  description: string
  unlocked: boolean
  progress: number
  total: number
}

export function AchievementsPanel() {
  const { totalSessions, dailyHistory, dailyGoal } = useStore(
    useShallow((s) => ({
      totalSessions: s.totalSessions,
      dailyHistory: s.dailyHistory,
      dailyGoal: s.dailyGoal,
    })),
  )
  const streak = useStreak()
  const { sessions: sessionCount } = useTodayStats()
  const focusHours = dailyHistory.reduce((sum, d) => sum + d.focusMinutes, 0) / 60
  const activeDays = dailyHistory.filter((d) => d.sessions > 0).length
  const bestDay = dailyHistory.reduce((m, d) => Math.max(m, d.sessions), 0)
  const tier = (
    id: string,
    icon: Achievement['icon'],
    label: string,
    description: string,
    value: number,
    total: number,
  ): Achievement => ({
    id,
    icon,
    label,
    description,
    unlocked: value >= total,
    progress: Math.min(total, Math.floor(value)),
    total,
  })

  const achievements: Achievement[] = [
    {
      id: 'first',
      icon: Timer,
      label: 'First Focus',
      description: 'Complete your first session',
      unlocked: totalSessions >= 1,
      progress: Math.min(1, totalSessions),
      total: 1,
    },
    {
      id: 's10',
      icon: Star,
      label: '10 Sessions',
      description: 'Complete 10 sessions total',
      unlocked: totalSessions >= 10,
      progress: Math.min(10, totalSessions),
      total: 10,
    },
    {
      id: 's100',
      icon: Trophy,
      label: 'Century',
      description: 'Complete 100 sessions',
      unlocked: totalSessions >= 100,
      progress: Math.min(100, totalSessions),
      total: 100,
    },
    {
      id: 's500',
      icon: Award,
      label: 'Legend',
      description: '500 total sessions',
      unlocked: totalSessions >= 500,
      progress: Math.min(500, totalSessions),
      total: 500,
    },
    {
      id: 'streak7',
      icon: Flame,
      label: '7-Day Streak',
      description: 'Focus 7 days in a row',
      unlocked: streak >= 7,
      progress: Math.min(7, streak),
      total: 7,
    },
    {
      id: 'str30',
      icon: Zap,
      label: '30-Day Streak',
      description: 'Focus 30 days in a row',
      unlocked: streak >= 30,
      progress: Math.min(30, streak),
      total: 30,
    },
    {
      id: 'goal',
      icon: Target,
      label: 'Goal Crusher',
      description: 'Hit your daily session goal',
      unlocked: sessionCount >= dailyGoal,
      progress: Math.min(dailyGoal, sessionCount),
      total: dailyGoal,
    },
    {
      id: 'prod',
      icon: TrendingUp,
      label: 'Productive',
      description: 'Complete 5+ sessions in a day',
      unlocked: sessionCount >= 5 || totalSessions >= 100,
      progress: Math.min(5, sessionCount),
      total: 5,
    },
    tier('s50', Medal, '50 Sessions', 'Complete 50 sessions total', totalSessions, 50),
    tier('s250', Gem, '250 Sessions', 'Complete 250 sessions total', totalSessions, 250),
    tier('s1000', Crown, '1000 Sessions', 'Complete 1000 sessions total', totalSessions, 1000),
    tier('str3', Sparkles, '3-Day Streak', 'Focus 3 days in a row', streak, 3),
    tier('str14', Rocket, '14-Day Streak', 'Focus 14 days in a row', streak, 14),
    tier('str60', Mountain, '60-Day Streak', 'Focus 60 days in a row', streak, 60),
    tier('h10', Clock, '10 Focus Hours', 'Focus for 10 hours in total', focusHours, 10),
    tier('h50', Hourglass, '50 Focus Hours', 'Focus for 50 hours in total', focusHours, 50),
    tier('h100', Brain, '100 Focus Hours', 'Focus for 100 hours in total', focusHours, 100),
    tier('d7', CalendarCheck, '7 Active Days', 'Focus on 7 different days', activeDays, 7),
    tier('d30', Calendar, '30 Active Days', 'Focus on 30 different days', activeDays, 30),
    tier('best8', Shield, 'Power Day', 'Complete 8 sessions in one day', bestDay, 8),
  ]

  const unlockedCount = achievements.filter((a) => a.unlocked).length

  // One tooltip for the whole grid, following the cursor (portal + position:fixed,
  // clamped to the viewport). It is always placed at the same offset from the
  // pointer, so the distance no longer changes from row to row (the old anchored
  // tooltip was positioned relative to each card, which also scaled on hover).
  // Position is written straight to the DOM, so mouse moves never re-render.
  const tooltipsEnabled = useTooltipsEnabled()
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  )
  const [hovered, setHovered] = useState(false)
  const [tipId, setTipId] = useState<string | null>(null)
  const lastPos = useRef({ x: 0, y: 0 })
  const tipRef = useRef<HTMLDivElement>(null)

  const placeTip = () => {
    const el = tipRef.current
    if (!el) return
    const gap = 10
    const pad = 12
    const { x: cx, y: cy } = lastPos.current
    // Measure where the element really sits (cancels zoom / transformed ancestors).
    el.style.transform = 'translate(0px, 0px)'
    const rect = el.getBoundingClientRect()
    const k = el.offsetWidth ? rect.width / el.offsetWidth : 1
    let x = cx + gap
    let y = cy + gap
    if (x + rect.width + pad > window.innerWidth) x = cx - rect.width - gap
    if (y + rect.height + pad > window.innerHeight) y = cy - rect.height - gap
    x = Math.max(pad, x)
    y = Math.max(pad, y)
    el.style.transform = `translate(${(x - rect.left) / k}px, ${(y - rect.top) / k}px)`
  }
  const trackMouse = (e: MouseEvent) => {
    lastPos.current = { x: e.clientX, y: e.clientY }
    placeTip()
  }
  useLayoutEffect(placeTip, [hovered, tipId, mounted])

  const tipItem = achievements.find((a) => a.id === tipId) ?? null
  const pctOf = (a: Achievement) => (a.total > 0 ? Math.round((a.progress / a.total) * 100) : 0)

  return (
    // `@container`: the layout below reacts to the card's own width (not the
    // viewport), so it also behaves in the md two-column and lg three-column grids.
    <div className="@container flex h-full min-w-0 flex-col gap-3">
      {/* Single-row header (never wraps). As the card narrows: first the word
          "unlocked" goes, then the whole "3/20" counter; the title truncates with "…". */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10">
            <Award className="h-3.5 w-3.5 text-primary" />
          </div>
          <h3
            className="min-w-0 truncate text-foreground"
            style={{ fontWeight: 600, fontSize: '0.9375rem' }}
          >
            Achievements
          </h3>
        </div>
        <span
          className="hidden shrink-0 whitespace-nowrap tabular-nums text-muted-foreground @[13rem]:block"
          style={{ fontSize: '0.72rem' }}
        >
          {unlockedCount}/{achievements.length}
          <span className="hidden @[16rem]:inline"> unlocked</span>
        </span>
      </div>

      {/* Fixed-size viewport: the card never grows, the grid scrolls inside it
          with the same ScrollArea (and scrollbar) as Ambient Sounds / Tasks. */}
      <div className="relative min-h-50 flex-1">
        <div className="absolute inset-0">
          <ScrollArea className="h-full pr-3">
            {/* 4 columns whenever the card is wide enough (so also in the 3-column
                desktop layout); 3, then 2, as the card shrinks (by window size or
                by the layout around it). px-1 / pt-1 leave space for the hover
                lift and shadow so the ScrollArea never clips them. */}
            <div className="grid grid-cols-2 content-start gap-2 px-1 pt-1 pb-2 @[15.5rem]:grid-cols-3 @[20rem]:grid-cols-4">
              {achievements.map((a) => {
                const Icon = a.unlocked ? a.icon : Lock
                const pct = pctOf(a)
                return (
                  <div
                    key={a.id}
                    onMouseEnter={(e) => {
                      setTipId(a.id)
                      setHovered(true)
                      trackMouse(e)
                      playUiSound('hover')
                    }}
                    onMouseMove={trackMouse}
                    onMouseLeave={() => setHovered(false)}
                    // Same hover language as FocusQueue / Goals: lift via translate
                    // (no layout shift, neighbours untouched), primary border,
                    // background tint and soft shadow.
                    className={[
                      'group relative flex min-w-0 cursor-default flex-col items-center gap-1 rounded-lg border p-2',
                      'transition-[translate,box-shadow,border-color,background-color] duration-200 ease-out',
                      'hover:z-10 hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md',
                      'motion-reduce:transition-none motion-reduce:hover:translate-y-0',
                      a.unlocked
                        ? 'border-primary/20 bg-primary/5 hover:bg-primary/10'
                        : 'border-border bg-card hover:bg-secondary/60',
                    ].join(' ')}
                  >
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-transform duration-200 ease-out group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100 ${
                        a.unlocked ? 'bg-primary/15' : 'bg-secondary'
                      }`}
                    >
                      <Icon
                        className={`h-4.5 w-4.5 ${a.unlocked ? 'text-primary' : 'text-muted-foreground/40'}`}
                        style={{ width: '1.05rem', height: '1.05rem' }}
                      />
                    </div>

                    <span
                      className={`w-full min-w-0 wrap-break-word text-center leading-tight transition-colors ${
                        a.unlocked
                          ? 'text-foreground'
                          : 'text-muted-foreground/50 group-hover:text-muted-foreground'
                      }`}
                      style={{ fontSize: '0.7rem', fontWeight: 500 }}
                    >
                      {a.label}
                    </span>

                    {!a.unlocked && (
                      <div
                        className="w-full overflow-hidden rounded-full bg-secondary"
                        style={{ height: 3 }}
                      >
                        <div
                          className="h-full rounded-full bg-primary/40 transition-[width,background-color] group-hover:bg-primary/70"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}
                    {a.unlocked && <Check className="h-3 w-3 text-primary" />}
                  </div>
                )
              })}
            </div>
          </ScrollArea>
        </div>
      </div>

      {mounted &&
        tooltipsEnabled &&
        createPortal(
          // Outer element = position only; inner = fade/scale (separate transforms).
          <div
            ref={tipRef}
            role="tooltip"
            aria-hidden={!hovered}
            className="pointer-events-none fixed left-0 top-0 z-9999 w-60 max-w-[calc(100vw-1.5rem)] [@media(hover:none)]:hidden"
          >
            <div
              className={`origin-top-left rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-md transition-[opacity,scale] duration-150 ease-out motion-reduce:transition-none ${
                hovered && tipItem ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
              }`}
            >
              {tipItem && (
                <>
                  <div className="flex items-start gap-2.5">
                    <div
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                        tipItem.unlocked ? 'bg-primary/15' : 'bg-secondary'
                      }`}
                    >
                      <tipItem.icon
                        className={`h-3.5 w-3.5 ${tipItem.unlocked ? 'text-primary' : 'text-muted-foreground'}`}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="min-w-0 truncate text-xs font-semibold text-foreground">
                          {tipItem.label}
                        </p>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-sm px-1 py-0.5 text-[10px] font-medium ${
                            tipItem.unlocked
                              ? 'bg-primary/10 text-primary'
                              : 'bg-secondary text-muted-foreground'
                          }`}
                        >
                          {tipItem.unlocked ? (
                            <Check aria-hidden="true" className="h-2.5 w-2.5" />
                          ) : (
                            <Lock aria-hidden="true" className="h-2.5 w-2.5" />
                          )}
                          {tipItem.unlocked ? 'Unlocked' : 'Locked'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                        {tipItem.description}
                      </p>
                    </div>
                  </div>

                  <dl className="mt-2.5 space-y-1 border-t border-border pt-2.5">
                    {tipItem.unlocked ? (
                      <div className="flex items-baseline justify-between gap-3 text-xs">
                        <dt className="text-muted-foreground">Goal</dt>
                        <dd
                          className="font-semibold tabular-nums text-foreground"
                          style={{ fontFamily: "'JetBrains Mono', monospace" }}
                        >
                          {tipItem.total} reached
                        </dd>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-baseline justify-between gap-3 text-xs">
                          <dt className="text-muted-foreground">Progress</dt>
                          <dd
                            className="font-semibold tabular-nums text-foreground"
                            style={{ fontFamily: "'JetBrains Mono', monospace" }}
                          >
                            {tipItem.progress}/{tipItem.total} ({pctOf(tipItem)}%)
                          </dd>
                        </div>
                        <div className="h-1 overflow-hidden rounded-full bg-secondary">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{ width: `${pctOf(tipItem)}%` }}
                          />
                        </div>
                        <div className="flex items-baseline justify-between gap-3 text-xs">
                          <dt className="text-muted-foreground">Remaining</dt>
                          <dd
                            className="font-semibold tabular-nums text-foreground"
                            style={{ fontFamily: "'JetBrains Mono', monospace" }}
                          >
                            {Math.max(0, tipItem.total - tipItem.progress)}
                          </dd>
                        </div>
                      </>
                    )}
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
