import { useRemaining } from '../hooks/useRemaining'
import { useTodayStats } from '../hooks/useTodayStats'
import { useShallow } from 'zustand/react/shallow'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type CSSProperties,
  type FocusEvent,
  type MouseEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetDescription } from './ui/sheet'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip'
import { Button } from './ui/button'
import { Badge } from './ui/badge'
import { ScrollArea } from './ui/scroll-area'
import { enqueueOp } from '../lib/cloud/sync'
import { useStore, type NotificationItem } from '../stores/useStore'
import { resolveShortcuts } from '../domain/shortcuts/shortcuts'
import {
  Bell,
  CheckCircle2,
  Coffee,
  Trophy,
  Target,
  Timer,
  Clock,
  Pin,
  Check,
  Inbox,
  X,
  Trash2,
  MousePointerClick,
} from 'lucide-react'
import { motion, AnimatePresence } from 'motion/react'

type IconType = ComponentType<{ className?: string }>

const NOTIF_META = {
  session_complete: { icon: CheckCircle2, color: 'text-primary', bg: 'bg-primary/10' },
  break_complete: { icon: Coffee, color: 'text-green-400', bg: 'bg-green-500/10' },
  task_complete: { icon: Trophy, color: 'text-yellow-400', bg: 'bg-yellow-500/10' },
  goal_achieved: { icon: Target, color: 'text-purple-400', bg: 'bg-purple-500/10' },
}

// ─── Tooltip ──────────────────────────────────────────────────────────────────
// One tooltip for the whole drawer, following the cursor (same method as SettingsDrawer):
// portal + position:fixed, clamped to the viewport, position written straight to the DOM.
// Any element with `data-tip="kind:id"` gets one (event delegation on the drawer).
// The header close button is the exception: it uses the regular Radix tooltip.

interface TipData {
  icon: IconType
  title: string
  badge?: { label: string; on: boolean }
  description?: string
  /** Colours for the icon square. Falls back to primary (or muted when the badge is off) */
  tone?: { color: string; bg: string }
  /** Small line at the bottom, for example "Click to apply" */
  hint?: string
  hintIcon?: IconType
}

// Tooltip description: at most four lines, then "…".
const TIP_DESCRIPTION_STYLE: CSSProperties = {
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: 4,
  overflow: 'hidden',
}

// The tooltip key of the element under the pointer / focus: the nearest `data-tip` ancestor.
function tipKeyOf(target: EventTarget): string | null {
  if (!(target instanceof Element)) return null
  return target.closest<HTMLElement>('[data-tip]')?.dataset.tip ?? null
}

function timeAgo(iso: string) {
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 60000) return 'Just now'
  if (ms < 3600000) return `${Math.floor(ms / 60000)}m ago`
  if (ms < 86400000) return `${Math.floor(ms / 3600000)}h ago`
  return new Date(iso).toLocaleDateString()
}

function isToday(iso: string) {
  return new Date(iso).toDateString() === new Date().toDateString()
}
function isYesterday(iso: string) {
  const d = new Date(iso)
  const y = new Date()
  y.setDate(y.getDate() - 1)
  return d.toDateString() === y.toDateString()
}
function dateGroupLabel(iso: string) {
  if (isToday(iso)) return 'Today'
  if (isYesterday(iso)) return 'Yesterday'
  return new Date(iso).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  })
}

function NotifRow({ item, onDismiss }: { item: NotificationItem; onDismiss: () => void }) {
  const { icon: Icon, color, bg } = NOTIF_META[item.type]
  return (
    <motion.div
      layout
      data-tip={`notif:${item.id}`}
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: item.read ? 0.6 : 1, x: 0 }}
      exit={{ opacity: 0, x: 16 }}
      className="group flex cursor-default gap-2.5 rounded-xl border border-border bg-card/50 p-2.5 transition-colors hover:bg-card @[15rem]:gap-3 @[15rem]:p-3"
    >
      <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${bg}`}>
        <Icon className={`h-4 w-4 ${color}`} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-1">
          <p
            className="text-foreground truncate min-w-0"
            style={{ fontSize: '0.8rem', fontWeight: 500, lineHeight: 1.4 }}
          >
            {item.title}
          </p>
          <div className="flex items-center gap-1 shrink-0">
            {!item.read && <div className="h-1.5 w-1.5 rounded-full bg-primary" />}
            <button
              type="button"
              data-tip={`dismiss:${item.id}`}
              aria-label="Dismiss notification"
              onClick={onDismiss}
              className="cursor-pointer opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-opacity text-muted-foreground hover:text-foreground p-0.5 rounded"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
        <p
          className="text-muted-foreground line-clamp-2 wrap-break-word"
          style={{ fontSize: '0.75rem' }}
        >
          {item.message}
        </p>
        <p className="mt-0.5 text-muted-foreground" style={{ fontSize: '0.7rem' }}>
          {timeAgo(item.timestamp)}
        </p>
      </div>
    </motion.div>
  )
}

export function NotificationCenter() {
  const {
    isNotificationCenterOpen,
    setNotificationCenterOpen,
    notifications,
    markAllNotificationsRead,
    mode,
    isRunning,
    dailyGoal,
    activeTaskId,
    tasks,
  } = useStore(
    useShallow((s) => ({
      isNotificationCenterOpen: s.isNotificationCenterOpen,
      setNotificationCenterOpen: s.setNotificationCenterOpen,
      notifications: s.notifications,
      markAllNotificationsRead: s.markAllNotificationsRead,
      mode: s.mode,
      isRunning: s.isRunning,
      dailyGoal: s.dailyGoal,
      activeTaskId: s.activeTaskId,
      tasks: s.tasks,
    })),
  )

  // Keyboard shortcut (default: O) opens the list. Esc closes it (the Sheet does that itself).
  // It is ignored while typing, with Ctrl/Alt/Cmd held, or while another dialog is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      const t = e.target
      if (
        t instanceof HTMLElement &&
        (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))
      )
        return
      const state = useStore.getState()
      if (state.isNotificationCenterOpen) return
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      if (e.code !== resolveShortcuts(state.settings.shortcuts).notifications) return
      e.preventDefault()
      setNotificationCenterOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setNotificationCenterOpen])

  // Clear a single notification (local dismiss via store)
  const dismiss = (id: string) => {
    useStore.setState((s) => ({ notifications: s.notifications.filter((n) => n.id !== id) }))
    enqueueOp('notification', 'delete', id, {})
  }
  const clearAll = () => {
    useStore.getState().notifications.forEach((n) => enqueueOp('notification', 'delete', n.id, {}))
    useStore.setState({ notifications: [] })
  }

  const unread = notifications.filter((n) => !n.read).length

  const timeLeft = useRemaining()
  const { sessions: todaySessions, focusMinutes: todayMins } = useTodayStats()
  const activeTask = tasks.find((t) => t.id === activeTaskId)
  const mins = Math.floor(timeLeft / 60)
    .toString()
    .padStart(2, '0')
  const secs = (timeLeft % 60).toString().padStart(2, '0')
  const modeLabel = { pomodoro: 'Focus', shortBreak: 'Short Break', longBreak: 'Long Break' }[mode]

  // Group notifications by actual date. The first group ("Today") collapses
  // anything from the current calendar day; older entries are grouped under
  // their real date so old items are never mislabeled as "Today".
  const groupedNotifs = (() => {
    const groups: { label: string; key: string; items: NotificationItem[] }[] = []
    for (const n of notifications) {
      const key = new Date(n.timestamp).toDateString()
      const found = groups.find((g) => g.key === key)
      if (found) found.items.push(n)
      else groups.push({ key, label: dateGroupLabel(n.timestamp), items: [n] })
    }
    return groups
  })()

  // ---------- Tooltip ----------
  // The position is written straight to the DOM, so mouse moves never re-render. Keyboard focus
  // shows it under the focused element. Scrolling and the wheel close it. Touch screens never
  // show it. (Escape is left alone: it closes the drawer.)
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  )
  const [hovered, setHovered] = useState(false)
  const [tipId, setTipId] = useState<string | null>(null)
  const lastPos = useRef({ x: 0, y: 0 })
  const tipRef = useRef<HTMLDivElement>(null)

  // Closing or reopening the drawer clears a stale tooltip (no mouseleave fires when the
  // content unmounts). Adjusting state while rendering is the supported way to do this.
  const [prevOpen, setPrevOpen] = useState(isNotificationCenterOpen)
  if (prevOpen !== isNotificationCenterOpen) {
    setPrevOpen(isNotificationCenterOpen)
    setHovered(false)
  }
  const tipVisible = hovered && isNotificationCenterOpen

  const placeTip = useCallback(() => {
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
  }, [])

  // Re-place after the content (and so the size) changes.
  useLayoutEffect(() => {
    placeTip()
  }, [placeTip, tipVisible, tipId, mounted, notifications, timeLeft])

  // While open: scrolling or the wheel closes it.
  useEffect(() => {
    if (!hovered) return
    const close = () => setHovered(false)
    window.addEventListener('scroll', close, true)
    window.addEventListener('wheel', close, { passive: true })
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('wheel', close)
    }
  }, [hovered])

  const hideTip = () => setHovered(false)

  const handleOver = (e: MouseEvent) => {
    const key = tipKeyOf(e.target)
    if (!key) {
      setHovered(false)
      return
    }
    lastPos.current = { x: e.clientX, y: e.clientY }
    setTipId(key)
    setHovered(true)
    placeTip()
  }

  const handleMove = (e: MouseEvent) => {
    if (!hovered) return
    lastPos.current = { x: e.clientX, y: e.clientY }
    placeTip()
  }

  // Keyboard focus: the tooltip goes under the focused element.
  const handleFocus = (e: FocusEvent) => {
    const key = tipKeyOf(e.target)
    if (!key || !(e.target instanceof HTMLElement) || !e.target.matches(':focus-visible')) return
    const r = e.target.getBoundingClientRect()
    lastPos.current = { x: r.left + r.width / 2, y: r.bottom - 10 }
    setTipId(key)
    setHovered(true)
    placeTip()
  }

  const buildTip = (key: string): TipData | null => {
    const sep = key.indexOf(':')
    const kind = sep === -1 ? key : key.slice(0, sep)
    const id = sep === -1 ? '' : key.slice(sep + 1)

    switch (kind) {
      case 'notif': {
        const n = notifications.find((x) => x.id === id)
        if (!n) return null
        const meta = NOTIF_META[n.type]
        return {
          icon: meta.icon,
          title: n.title,
          badge: { label: n.read ? 'Read' : 'New', on: !n.read },
          description: n.message,
          tone: { color: meta.color, bg: meta.bg },
          hint: new Date(n.timestamp).toLocaleString(),
          hintIcon: Clock,
        }
      }
      case 'dismiss':
        return {
          icon: X,
          title: 'Dismiss',
          description: 'Remove this notification from the list.',
          hint: 'Click to dismiss',
        }
      case 'readAll':
        return {
          icon: Check,
          title: 'Mark all as read',
          badge: { label: `${unread} new`, on: true },
          description: 'Keeps the notifications and clears the unread dots.',
          hint: 'Click to mark all',
        }
      case 'clearAll':
        return {
          icon: Trash2,
          title: 'Clear all',
          badge: { label: `${notifications.length}`, on: true },
          description: 'Remove every notification. This cannot be undone.',
          hint: 'Click to clear',
        }
      case 'status':
        return {
          icon: Timer,
          title: isRunning ? 'Session active' : 'Timer paused',
          badge: { label: isRunning ? 'Running' : 'Paused', on: isRunning },
          description: `${modeLabel} · ${mins}:${secs} left`,
        }
      case 'activeTask':
        if (!activeTask) return null
        return {
          icon: Pin,
          title: 'Active task',
          description: activeTask.title,
        }
      case 'focusToday':
        return {
          icon: Timer,
          title: 'Focus today',
          description: 'Time you spent in focus sessions today.',
        }
      case 'sessionsToday':
        return {
          icon: Target,
          title: 'Sessions today',
          badge: { label: `${todaySessions}/${dailyGoal}`, on: true },
          description: 'Focus sessions completed today against your daily goal.',
        }
      default:
        return null
    }
  }

  const tipItem = tipId ? buildTip(tipId) : null
  const tipOff = tipItem?.badge ? !tipItem.badge.on : false
  const HintIcon = tipItem?.hintIcon ?? MousePointerClick

  return (
    <Sheet open={isNotificationCenterOpen} onOpenChange={setNotificationCenterOpen}>
      <SheetContent
        className="flex flex-col gap-0 p-0 w-full sm:max-w-90 [&>button.absolute]:hidden"
        side="right"
        style={{ height: '100dvh' }}
        onMouseOver={handleOver}
        onMouseMove={handleMove}
        onMouseLeave={hideTip}
        onFocus={handleFocus}
        onBlur={hideTip}
      >
        <SheetTitle className="sr-only">Notifications</SheetTitle>
        <SheetDescription className="sr-only">
          Recent focus session, break, task, and goal notifications.
        </SheetDescription>
        {/* ── Sticky header ─────────────────────────────────────────────── */}
        <div className="shrink-0 space-y-2.5 border-b border-border px-3 py-3 sm:px-5 sm:py-3.5">
          {/* Row 1: title + close */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Bell className="h-4 w-4 shrink-0 text-primary" />
              <h2
                className="min-w-0 truncate text-foreground"
                style={{ fontWeight: 600, fontSize: '1rem' }}
              >
                Notifications
              </h2>
              {unread > 0 && (
                <Badge className="shrink-0 bg-primary/15 text-primary border-primary/20 px-1.5 py-0 text-xs">
                  {unread}
                </Badge>
              )}
            </div>
            {/* Close button with a tooltip. SheetClose triggers onOpenChange(false). */}
            <TooltipProvider delayDuration={200}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <SheetClose asChild>
                    <button
                      type="button"
                      data-custom-close
                      aria-label="Close (Esc)"
                      className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-secondary text-muted-foreground hover:bg-card hover:text-foreground transition-all"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </SheetClose>
                </TooltipTrigger>
                <TooltipContent side="bottom" className="z-100 flex items-center gap-2">
                  <span>Close</span>
                  <kbd className="rounded border border-border/60 bg-muted/20 px-1.5 py-0.5 font-mono text-[10px] leading-none">
                    Esc
                  </kbd>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>

          {/* Row 2: actions */}
          {notifications.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {unread > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  data-tip="readAll"
                  className="h-7 gap-1 text-muted-foreground hover:text-foreground px-2"
                  onClick={markAllNotificationsRead}
                  style={{ fontSize: '0.75rem' }}
                >
                  <Check className="h-3 w-3" />
                  Read all
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                data-tip="clearAll"
                className="h-7 gap-1 text-muted-foreground hover:text-destructive px-2"
                onClick={clearAll}
                style={{ fontSize: '0.75rem' }}
              >
                <Trash2 className="h-3 w-3" />
                Clear
              </Button>
            </div>
          )}
        </div>

        <ScrollArea className="min-h-0 flex-1 *:data-radix-scroll-area-viewport:max-h-full [&>[data-radix-scroll-area-viewport]>div]:block!">
          <div className="@container min-w-0 space-y-5 px-3 py-4 sm:px-4">
            {/* Live status widget */}
            <div className="rounded-xl border border-border bg-card/60 overflow-hidden">
              <div
                data-tip="status"
                className="cursor-default border-b border-border bg-secondary/30 px-3 py-2 @[15rem]:px-3.5"
              >
                <div className="flex items-center gap-1.5">
                  <div
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${isRunning ? 'bg-green-400 animate-pulse' : 'bg-muted-foreground'}`}
                  />
                  <span
                    className="min-w-0 truncate text-foreground"
                    style={{ fontSize: '0.75rem', fontWeight: 600 }}
                  >
                    {isRunning ? 'Session active' : 'Timer paused'}
                  </span>
                </div>
              </div>
              <div className="space-y-2.5 p-3 @[15rem]:p-3.5">
                <div
                  data-tip="status"
                  className="flex cursor-default items-center justify-between gap-2"
                >
                  <span
                    className="flex min-w-0 items-center gap-2 text-muted-foreground"
                    style={{ fontSize: '0.8rem' }}
                  >
                    <Timer className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{modeLabel}</span>
                  </span>
                  <span
                    className="shrink-0 tabular-nums text-foreground"
                    style={{
                      fontFamily: "'JetBrains Mono', monospace",
                      fontWeight: 700,
                      fontSize: '1.125rem',
                    }}
                  >
                    {mins}:{secs}
                  </span>
                </div>
                {activeTask && (
                  <p
                    data-tip="activeTask"
                    className="flex min-w-0 cursor-default items-center gap-1.5 text-muted-foreground"
                    style={{ fontSize: '0.75rem' }}
                  >
                    <Pin className="h-3 w-3 shrink-0" />
                    <span className="min-w-0 truncate">{activeTask.title}</span>
                  </p>
                )}
                <div className="grid grid-cols-1 gap-2 pt-0.5 @[13rem]:grid-cols-2">
                  <div
                    data-tip="focusToday"
                    className="min-w-0 cursor-default rounded-lg bg-secondary/50 px-2.5 py-2 text-center"
                  >
                    <p
                      className="truncate text-foreground tabular-nums"
                      style={{
                        fontFamily: "'JetBrains Mono', monospace",
                        fontWeight: 700,
                        fontSize: '1rem',
                      }}
                    >
                      {todayMins >= 60 ? `${(todayMins / 60).toFixed(1)}h` : `${todayMins}m`}
                    </p>
                    <p className="truncate text-muted-foreground" style={{ fontSize: '0.65rem' }}>
                      Focus today
                    </p>
                  </div>
                  <div
                    data-tip="sessionsToday"
                    className="min-w-0 cursor-default rounded-lg bg-secondary/50 px-2.5 py-2 text-center"
                  >
                    <p
                      className="truncate text-foreground tabular-nums"
                      style={{
                        fontFamily: "'JetBrains Mono', monospace",
                        fontWeight: 700,
                        fontSize: '1rem',
                      }}
                    >
                      {todaySessions}/{dailyGoal}
                    </p>
                    <p className="truncate text-muted-foreground" style={{ fontSize: '0.65rem' }}>
                      Sessions
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Grouped notifications */}
            {notifications.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-10 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-secondary">
                  <Inbox className="h-6 w-6 text-muted-foreground" />
                </div>
                <div>
                  <p className="text-foreground" style={{ fontSize: '0.9375rem', fontWeight: 500 }}>
                    You&apos;re all caught up
                  </p>
                  <p className="text-muted-foreground mt-0.5" style={{ fontSize: '0.8rem' }}>
                    No notifications yet
                  </p>
                </div>
              </div>
            ) : (
              <>
                {groupedNotifs.map((group) => (
                  <div key={group.key} className="space-y-2">
                    <p
                      className="text-muted-foreground px-1"
                      style={{
                        fontSize: '0.7rem',
                        fontWeight: 600,
                        textTransform: 'uppercase',
                        letterSpacing: '0.06em',
                      }}
                    >
                      {group.label}
                    </p>
                    <AnimatePresence>
                      {group.items.map((n) => (
                        <NotifRow key={n.id} item={n} onDismiss={() => dismiss(n.id)} />
                      ))}
                    </AnimatePresence>
                  </div>
                ))}
              </>
            )}
          </div>
        </ScrollArea>
      </SheetContent>

      {mounted &&
        createPortal(
          // Outer element = position only; inner = fade/scale (separate transforms).
          // z-100 keeps it above the drawer and its overlay.
          <div
            ref={tipRef}
            role="tooltip"
            aria-hidden={!tipVisible}
            className="pointer-events-none fixed left-0 top-0 z-100 w-56 max-w-[calc(100vw-1.5rem)] [@media(hover:none)]:hidden"
          >
            <div
              className={`origin-top-left rounded-xl border border-border bg-popover p-2.5 text-popover-foreground shadow-xl transition-[opacity,scale] duration-150 ease-out motion-reduce:transition-none ${
                tipVisible && tipItem ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
              }`}
            >
              {tipItem && (
                <>
                  <div className="flex items-start gap-2.5">
                    <div
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                        tipItem.tone?.bg ?? (tipOff ? 'bg-secondary' : 'bg-primary/15')
                      }`}
                    >
                      <tipItem.icon
                        className={`h-3.5 w-3.5 ${
                          tipItem.tone?.color ?? (tipOff ? 'text-muted-foreground' : 'text-primary')
                        }`}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="min-w-0 truncate text-xs font-semibold text-foreground">
                          {tipItem.title}
                        </p>
                        {tipItem.badge && (
                          <span
                            className={`inline-flex max-w-[45%] shrink-0 items-center truncate rounded-sm px-1 py-0.5 text-[10px] font-medium tabular-nums ${
                              tipItem.badge.on
                                ? 'bg-primary/10 text-primary'
                                : 'bg-secondary text-muted-foreground'
                            }`}
                          >
                            {tipItem.badge.label}
                          </span>
                        )}
                      </div>
                      {tipItem.description && (
                        <p
                          className="mt-0.5 text-[11px] leading-snug text-muted-foreground wrap-anywhere"
                          style={TIP_DESCRIPTION_STYLE}
                        >
                          {tipItem.description}
                        </p>
                      )}
                    </div>
                  </div>

                  {tipItem.hint && (
                    <p className="mt-2.5 flex items-center gap-1.5 border-t border-border pt-2 text-[11px] text-muted-foreground">
                      <HintIcon className="h-3 w-3 shrink-0" aria-hidden />
                      <span className="min-w-0 truncate">{tipItem.hint}</span>
                    </p>
                  )}
                </>
              )}
            </div>
          </div>,
          document.body,
        )}
    </Sheet>
  )
}
