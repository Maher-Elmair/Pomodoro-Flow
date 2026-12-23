import { useShallow } from 'zustand/react/shallow'
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { Toaster } from './components/ui/sonner'
import { TooltipProvider } from './components/ui/tooltip'
import { toast } from 'sonner'
import { useStore } from './stores/useStore'
import { actionForCode, resolveShortcuts } from './domain/shortcuts/shortcuts'
import { useIdleDetection } from './hooks/useIdleDetection'
import ParticlesBackground from './components/ParticlesBackground'
import { MotivationWidget } from './components/MotivationWidget'
import { KeyboardShortcuts } from './components/KeyboardShortcuts'
import { SessionFlowViz } from './components/timer/SessionFlowViz'
import { ActiveFocusPanel } from './components/focus/ActiveFocusPanel'
import { FocusQueue } from './components/focus/FocusQueue'
import { TodaySummary } from './components/TodaySummary'
import { StatsPanel } from './components/StatsPanel'
import { Skeleton } from './components/ui/skeleton'
import { Header, headerLayoutClass } from './components/Header'
import { TimerController } from './components/timer/TimerController'
import { PomodoroTimer } from './components/timer/PomodoroTimer'
import { NoTaskWarningModal } from './components/tasks/NoTaskWarningModal'
import { TaskSwitchConfirmModal } from './components/tasks/TaskSwitchConfirmModal'
import { TaskManager } from './components/tasks/TaskManager'
import { SessionCompletionModal } from './components/SessionCompletionModal'
import { FocusMode } from './components/FocusMode'
import { BackgroundSounds } from './components/BackgroundSounds'
import { SettingsDrawer } from './components/SettingsDrawer'
import { CommandPalette } from './components/CommandPalette'
import { NotificationCenter } from './components/NotificationCenter'
import { AccountPanel } from './components/account/AccountPanel'
import { Onboarding } from './components/onboarding/Onboarding'
import { useOnboardingStore } from './stores/onboardingStore'
import { MigrationDialog } from './components/account/MigrationDialog'
import { useAuthSession } from './hooks/useAuthSession'
import { isCloudSyncEnabled, startSync, stopSync } from './lib/cloud/sync'
import { claimDeviceForUser, handleSignedOut } from './lib/cloud/accountScope'

// Below-the-fold, chart-heavy panels are code-split so the timer and task
// manager stay in the critical bundle. Fallbacks match each card's footprint
// so the layout never shifts.
const SessionHistory = lazy(() =>
  import('./components/SessionHistory').then((m) => ({ default: m.SessionHistory })),
)

function PanelFallback({ height = 220 }: { height?: number }) {
  return (
    <div className="space-y-3" style={{ minHeight: height }}>
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-[calc(100%-2rem)] w-full" style={{ height: height - 40 }} />
    </div>
  )
}

const GoalsPanel = lazy(() =>
  import('./components/GoalsPanel').then((m) => ({ default: m.GoalsPanel })),
)

const AchievementsPanel = lazy(() =>
  import('./components/AchievementsPanel').then((m) => ({
    default: m.AchievementsPanel,
  })),
)

const AnalyticsPanel = lazy(() =>
  import('./components/analytics/AnalyticsPanel').then((m) => ({
    default: m.AnalyticsPanel,
  })),
)

function Card({
  children,
  className = '',
  id,
  tour,
}: {
  children?: ReactNode
  className?: string
  id?: string
  /** Marks the card as a stop of the first-run tour. */
  tour?: string
}) {
  return (
    <motion.div
      id={id}
      data-tour={tour}
      whileHover={{ y: -2, boxShadow: '0 10px 30px -12px rgba(0,0,0,0.35)' }}
      transition={{ type: 'spring', stiffness: 320, damping: 26 }}
      className={`rounded-2xl border border-border bg-card p-5 transition-colors hover:border-primary/25 ${className}`}
    >
      {children}
    </motion.div>
  )
}

/**
 * Main Dashboard – Application Integration Layer.
 *
 * Serves as the central integration point of Pomodoro Flow, coordinating
 * the application's core modules, component interactions, and UI lifecycle.
 *
 * Integrates timer management, task tracking, focus sessions, productivity
 * statistics and analytics, goals, achievements, user preferences,
 * notifications, keyboard shortcuts, and background sounds.
 *
 * Follows an Offline-First architecture, prioritizing local data access
 * and application functionality, while leveraging Supabase as the backend
 * for data management, transfer, and synchronization across devices.
 * Core features remain accessible locally, even without an internet connection.
 */

function Dashboard() {
  const {
    settings,
    updateSettings,
    resetTimer,
    setMode,
    setFocusMode,
    setSettingsOpen,
    requestStart,
  } = useStore(
    useShallow((s) => ({
      settings: s.settings,
      updateSettings: s.updateSettings,
      resetTimer: s.resetTimer,
      setMode: s.setMode,
      setFocusMode: s.setFocusMode,
      setSettingsOpen: s.setSettingsOpen,
      requestStart: s.requestStart,
    })),
  )

  // Apply theme via class toggle. The pre-hydration script in layout.tsx applies
  // this synchronously on first paint; this effect keeps the class in sync when
  // the user changes the setting and listens to system changes.
  useEffect(() => {
    const apply = () => {
      const t = settings.theme
      const isDark =
        t === 'dark' ||
        (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
      document.documentElement.classList.toggle('dark', isDark)
      document.documentElement.style.colorScheme = isDark ? 'dark' : 'light'
    }
    apply()
    if (settings.theme === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)')
      mq.addEventListener('change', apply)
      return () => mq.removeEventListener('change', apply)
    }
  }, [settings.theme])

  // Toast when start is blocked because no task is selected
  useEffect(() => {
    const onNoTask = () =>
      toast.warning('Pick a task before starting a focus session', {
        description: 'Choose or create a task to track your progress.',
        duration: 2400,
      })
    window.addEventListener('focusflow:no-task', onNoTask)
    return () => window.removeEventListener('focusflow:no-task', onNoTask)
  }, [])

  // Global keyboard shortcuts — one listener, bindings from settings.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const t = e.target as HTMLElement | null
      const tag = t?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t?.isContentEditable) return
      const st = useStore.getState()
      // Never fire page commands behind an open dialog / sheet / palette.
      if (st.isCommandPaletteOpen || document.querySelector('[role="dialog"],[role="alertdialog"]'))
        return
      const action = actionForCode(resolveShortcuts(st.settings.shortcuts), e.code)
      if (!action) return
      // Let Space/Enter activate a focused button normally — except our own
      // start/pause which should win to avoid toggling twice.
      e.preventDefault()
      switch (action) {
        case 'startPause': {
          if (st.isFocusMode) return
          ;(document.activeElement as HTMLElement | null)?.blur?.()
          const running = st.isRunning
          requestStart()
          toast(running ? 'Timer paused' : 'Timer started', { duration: 1200 })
          return
        }
        case 'reset':
          if (st.isFocusMode) return
          resetTimer()
          toast('Timer reset', { duration: 1200 })
          return
        case 'newTask':
          document.dispatchEvent(new CustomEvent('open-add-task'))
          return
        case 'focusMode':
          setFocusMode(!st.isFocusMode)
          return
        case 'openSettings':
          setSettingsOpen(true)
          return
        case 'commandPalette':
          st.setCommandPaletteOpen(true)
          return
        case 'notifications':
          st.setNotificationCenterOpen(true)
          return
        case 'account':
          st.setAccountPanelOpen(true)
          return
        case 'toggleTheme': {
          const next = st.settings.theme === 'dark' ? 'light' : 'dark'
          updateSettings({ theme: next })
          toast(`Switched to ${next} mode`, { duration: 1200 })
          return
        }
        case 'modeFocus':
          setMode('pomodoro')
          return
        case 'modeShortBreak':
          setMode('shortBreak')
          return
        case 'modeLongBreak':
          setMode('longBreak')
          return
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [requestStart, resetTimer, setFocusMode, setMode, setSettingsOpen, updateSettings])

  // Lock the Tasks column to the measured height of the Timer column (desktop
  // only) so both columns stay equal and the task list scrolls internally.
  const leftColRef = useRef<HTMLDivElement>(null)
  const [leftColHeight, setLeftColHeight] = useState<number | null>(null)
  useEffect(() => {
    const el = leftColRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const mq = window.matchMedia('(min-width: 1024px)')
    const measure = () =>
      setLeftColHeight(mq.matches ? Math.round(el.getBoundingClientRect().height) : null)
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    mq.addEventListener('change', measure)
    measure()
    return () => {
      ro.disconnect()
      mq.removeEventListener('change', measure)
    }
  }, [])

  const headerPosition = useStore((s) => s.settings.headerPosition ?? 'top')
  const headerFloating = useStore((s) => s.settings.headerFloating === true)

  return (
    <div
      className={`isolate min-h-screen bg-background text-foreground ${headerLayoutClass(headerPosition, headerFloating)}`}
    >
      {/* ambient particle background */}
      <ParticlesBackground />
      {/* Header */}
      <Header />

      <main className="mx-auto max-w-7xl px-4 pb-16 pt-5 sm:px-6 lg:px-8 space-y-4">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)] lg:items-start">
          <div ref={leftColRef} className="flex flex-col gap-3">
            <Card tour="timer" className="relative overflow-hidden">
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'radial-gradient(circle at 50% 30%, rgba(249,115,22,0.10) 0%, transparent 65%)',
                }}
              />
              <div className="relative space-y-4">
                {/* Pomodoro Timer */}
                <PomodoroTimer />
                <div className="border-t border-border pt-3">
                  {/* Session Flow Visualization */}
                  <SessionFlowViz />
                </div>
              </div>
            </Card>

            <Card tour="focus" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="relative flex h-2 w-2 shrink-0">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60" />
                    <span className="relative inline-flex h-full w-full rounded-full bg-primary" />
                  </span>
                  <span
                    className="truncate text-foreground"
                    style={{ fontWeight: 600, fontSize: '0.8125rem' }}
                  >
                    Currently Focusing
                  </span>
                </div>
                <span
                  className="whitespace-nowrap text-muted-foreground uppercase tracking-wider"
                  style={{ fontSize: '0.6rem', fontWeight: 600 }}
                >
                  Focus Session
                </span>
              </div>
              {/* Active Focus Panel */}
              <ActiveFocusPanel />

              <div className="border-t border-border/70 pt-3">
                {/* Focus Queue */}
                <FocusQueue />
              </div>
            </Card>
          </div>

          <div
            className="flex min-h-0 flex-col gap-4"
            style={leftColHeight ? { height: leftColHeight } : { maxHeight: '58rem' }}
          >
            <Card
              id="tasks-section"
              tour="tasks"
              className="flex min-h-0 flex-1 flex-col scroll-mt-24"
            >
              {/* Task Manager */}
              <TaskManager />
            </Card>
            <Card tour="today">
              {/* Today's Summary */}
              <TodaySummary />
            </Card>
          </div>
        </div>

        <Card tour="stats">
          {/* Stats Panel */}
          <StatsPanel />
        </Card>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Card tour="history">
            {/* Session History (lazy + Suspense) */}
            <Suspense fallback={<PanelFallback height={260} />}>
              <SessionHistory />
            </Suspense>
          </Card>
          <Card tour="analytics">
            {/* AnalyticsPanel (lazy + Suspense) */}
            <Suspense fallback={<PanelFallback height={260} />}>
              <AnalyticsPanel />
            </Suspense>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 lg:items-stretch">
          <Card tour="goals" className="flex h-full flex-col">
            {/* GoalsPanel (lazy + Suspense) */}
            <Suspense fallback={<PanelFallback />}>
              <GoalsPanel />
            </Suspense>
          </Card>
          <Card tour="achievements" className="flex h-full flex-col">
            {/* AchievementsPanel (lazy + Suspense) */}
            <Suspense fallback={<PanelFallback />}>
              <AchievementsPanel />
            </Suspense>
          </Card>
          <Card tour="sounds" className="flex h-full flex-col md:col-span-2 lg:col-span-1">
            {/* Background Sounds */}
            <BackgroundSounds />
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card tour="motivation">
            {/* Motivation Widget */}
            <MotivationWidget />
          </Card>
          <Card tour="shortcuts">
            {/* Keyboard Shortcuts */}
            <KeyboardShortcuts />
          </Card>
        </div>
      </main>

      {/* Timer Controller */}
      <TimerController />
      {/* Focus Mode */}
      <FocusMode />
      {/* Settings Drawer */}
      <SettingsDrawer />
      {/* session completion modal */}
      <SessionCompletionModal />
      {/* No Task Warning Modal */}
      <NoTaskWarningModal />
      {/* Task Switch Confirm Modal */}
      <TaskSwitchConfirmModal />
      {/* Command Palette */}
      <CommandPalette />
      {/* Notification Center */}
      <NotificationCenter />
      {/* Account Panel */}
      <AccountPanel />
      {/* First-run tour */}
      <Onboarding />
    </div>
  )
}

function AppShell() {
  const { user } = useAuthSession()
  useIdleDetection()

  const previousUserIdRef = useRef<string | null>(null)

  // Start/stop cloud sync based on auth state. App is fully usable as guest.
  // The local store is account-scoped: when a different account signs in,
  // `startSync` asks what to do with the data kept on the device (import or remove)
  // before pulling, and a sign-out keeps or removes the device copy as the user chose.
  useEffect(() => {
    const nextUserId = user?.id ?? null
    const previousUserId = previousUserIdRef.current
    previousUserIdRef.current = nextUserId

    if (nextUserId) {
      if (isCloudSyncEnabled()) {
        startSync(nextUserId).catch((e) => console.error('[sync] start failed', e))
      } else {
        claimDeviceForUser(nextUserId)
      }
      return
    }

    stopSync()
    if (previousUserId) handleSignedOut(previousUserId, isCloudSyncEnabled())
  }, [user?.id])
  return (
    <>
      {/* Dashboard */}
      <Dashboard />
      {/* Migration Dialog */}
      <MigrationDialog />
      {/* Sonner Toaster */}
      <Toaster richColors position="bottom-right" />
    </>
  )
}

export default function App() {
  const settingTooltips = useStore((s) => s.settings.tooltipsEnabled !== false)
  // The tour has its own cursor card; the app's tooltips stay quiet while it runs.
  const tourRunning = useOnboardingStore((s) => s.running)
  const tooltipsEnabled = settingTooltips && !tourRunning
  return (
    <TooltipProvider enabled={tooltipsEnabled}>
      <AppShell />
    </TooltipProvider>
  )
}
