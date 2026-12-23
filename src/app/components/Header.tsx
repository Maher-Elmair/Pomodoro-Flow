import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import Image from 'next/image'
import { useShallow } from 'zustand/react/shallow'
import { Sun, Moon, Bell, Settings, Maximize2, LayoutGrid, X, type LucideIcon } from 'lucide-react'
// import { Timer } from 'lucide-react' // Old brand icon: see the commented block above `brandLogo`.
import { Button } from './ui/button'
import { useStore } from '../stores/useStore'
import { Tooltip, TooltipContent, TooltipHotkey, TooltipTrigger } from './ui/tooltip'
import { playUiSound } from '../lib/sounds'
import { useAuthSession } from '../hooks/useAuthSession'
import { useSyncStatus } from '../hooks/useSyncStatus'
import { syncDotClass } from './account/syncDot'
import type { HeaderPosition } from '../domain/pomodoro/timer.types'
import { ONBOARDING_HEADER_FLOAT_EVENT } from '../domain/onboarding/onboarding.rules'

// ═════════════════════════════════════════════════════════════════════════════
// Constants
// ═════════════════════════════════════════════════════════════════════════════

// Icon buttons of the top header (sm and up). They grow slightly on very large screens.
const ICON_BUTTON_CLASS =
  'h-8 w-8 cursor-pointer rounded-lg text-muted-foreground hover:text-foreground 2xl:h-9 2xl:w-9'
const ICON_CLASS = 'h-4 w-4 2xl:h-4.5 2xl:w-4.5'

/**
 * Padding the page needs so the docked header never covers content. The top header is
 * sticky (it already takes space), the others are fixed. Below sm the bottom bar is always
 * used and the page already has its own bottom padding. A floating header needs nothing.
 */
export function headerLayoutClass(position: HeaderPosition, floating: boolean): string {
  if (floating) return ''
  switch (position) {
    case 'left':
      return 'sm:pl-16 2xl:pl-18'
    case 'right':
      return 'sm:pr-16 2xl:pr-18'
    case 'bottom':
      return 'sm:pb-14 2xl:pb-16'
    default:
      return ''
  }
}

// ─── Floating button geometry ───────────────────────────────────────────────
const FLOAT_STORAGE_KEY = 'pomodoroflow-floating-header'
/** Distance kept between the button and the screen edges, also used for the corner spots. */
const FLOAT_MARGIN = 16
/** Pixels the pointer must travel before a press becomes a drag instead of a click. */
const FLOAT_DRAG_THRESHOLD = 6
/** Height a vertical action panel needs next to the button. */
const FLOAT_PANEL_LENGTH = 270
/** How far ahead (ms) the release velocity is projected, so a quick flick reaches the far corner. */
const FLOAT_FLICK_MS = 120

type FloatCorner = 'tl' | 'tr' | 'bl' | 'br'
const FLOAT_CORNERS: readonly FloatCorner[] = ['tl', 'tr', 'bl', 'br']

function subscribeViewport(onChange: () => void) {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}
const getViewportKey = () => `${window.innerWidth}x${window.innerHeight}`

interface FloatSaved {
  /** The header position setting the corner was chosen under; a different preset resets it. */
  preset: HeaderPosition
  corner: FloatCorner
}

function readFloatSaved(preset: HeaderPosition): FloatSaved | null {
  try {
    const raw = localStorage.getItem(FLOAT_STORAGE_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<FloatSaved>
    if (v.preset !== preset || !FLOAT_CORNERS.includes(v.corner as FloatCorner)) return null
    return { preset, corner: v.corner as FloatCorner }
  } catch {
    return null
  }
}

function writeFloatSaved(value: FloatSaved | null) {
  try {
    if (value) localStorage.setItem(FLOAT_STORAGE_KEY, JSON.stringify(value))
    else localStorage.removeItem(FLOAT_STORAGE_KEY)
  } catch {
    // Storage can be unavailable (private mode); the corner is then simply not remembered.
  }
}

/** Corner used until the user picks one: it follows the header position setting. */
function defaultFloatCorner(preset: HeaderPosition, vw: number): FloatCorner {
  if (vw < 640) return 'br'
  switch (preset) {
    case 'left':
      return 'bl'
    case 'bottom':
    case 'right':
      return 'br'
    default:
      return 'tr'
  }
}

/** Top-left pixel of the button when it rests in `corner`. */
function floatCornerPos(corner: FloatCorner, vw: number, vh: number, size: number) {
  return {
    x:
      corner === 'tl' || corner === 'bl'
        ? FLOAT_MARGIN
        : Math.max(FLOAT_MARGIN, vw - size - FLOAT_MARGIN),
    y:
      corner === 'tl' || corner === 'tr'
        ? FLOAT_MARGIN
        : Math.max(FLOAT_MARGIN, vh - size - FLOAT_MARGIN),
  }
}

const MOBILE_ACTIONS_ID = 'header-mobile-actions'

function syncTitle(status: string, pending: number) {
  const queued = pending > 0 ? ` — ${pending} pending` : ''
  switch (status) {
    case 'error':
      return `Sync failed${queued}`
    case 'offline':
      return 'Offline — changes saved locally'
    case 'syncing':
      return 'Syncing…'
    case 'pending':
      return `Waiting to sync${queued}`
    case 'synced':
      return 'Synced'
    default:
      return ''
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// Small pieces
// ═════════════════════════════════════════════════════════════════════════════

/** Unread counter. The parent must be `relative`; `className` places the badge. */
function UnreadBadge({ count, className }: { count: number; className: string }) {
  if (count <= 0) return null
  return (
    <span
      aria-hidden="true"
      className={`absolute flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-0.75 text-[0.55rem] font-bold leading-none text-primary-foreground ${className}`}
    >
      {count > 99 ? '99+' : count}
    </span>
  )
}

interface AccountButtonProps {
  signedIn: boolean
  avatarUrl: string | null
  initials: string
  status: string
  pending: number
  onClick: () => void
  /** Size classes of the round button. */
  className: string
}

/** Avatar (or initials) with the sync dot. Used by both the top header and the bottom bar. */
function AccountButton({
  signedIn,
  avatarUrl,
  initials,
  status,
  pending,
  onClick,
  className,
}: AccountButtonProps) {
  // Remembers the URL that failed to load, so we fall back to the initials without
  // touching the DOM by hand (and retry if the URL changes).
  const [failedUrl, setFailedUrl] = useState<string | null>(null)

  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Account"
        onClick={onClick}
        className={`flex cursor-pointer items-center justify-center overflow-hidden rounded-full bg-primary font-bold text-primary-foreground transition-opacity hover:opacity-80 ${className}`}
      >
        {avatarUrl && avatarUrl !== failedUrl ? (
          // `unoptimized`: the avatar comes from an external provider (Google, GitHub...),
          // so it must not go through the Next.js image optimizer / remotePatterns config.
          <Image
            src={avatarUrl}
            alt=""
            width={36}
            height={36}
            unoptimized
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
            onError={() => setFailedUrl(avatarUrl)}
          />
        ) : (
          initials
        )}
      </button>
      {signedIn && (
        <span
          className={`pointer-events-none absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-background ${syncDotClass(status, pending)}`}
          title={syncTitle(status, pending)}
        />
      )}
    </div>
  )
}

interface MobileAction {
  key: string
  /** Short visible label (truncated with "…" when the screen is tiny). */
  label: string
  ariaLabel: string
  /** Same tooltip text and shortcut as the matching button of the top header. */
  tip: string
  hotkey: string
  Icon: LucideIcon
  onSelect: () => void
  /** Keep the bottom bar expanded after the action (e.g. theme toggle). */
  keepOpen?: boolean
  badge?: number
}

// ═════════════════════════════════════════════════════════════════════════════
// Header
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Two layouts, switched with CSS only (so there is no hydration mismatch):
 *
 *   sm and up   Sticky top header: logo + name on the left, icon buttons with
 *               tooltips (and shortcut keys) on the right. Sizes step up at 2xl.
 *
 *   below sm    Bottom bar: logo only on the left, Account + a grid button on the
 *               right. The grid button expands the bar upward and shows every action
 *               as an icon with its name under it; the button turns into an X to
 *               collapse it. Labels scale with the screen width and are truncated
 *               with "…", so nothing ever leaves the screen.
 *
 * NOTE: the bottom bar is `fixed`, so the page needs bottom padding on small screens,
 * e.g. on the layout wrapper: `pb-[calc(3.5rem+env(safe-area-inset-bottom))] sm:pb-0`.
 */
export function Header() {
  const {
    settings,
    updateSettings,
    setSettingsOpen,
    setFocusMode,
    notifications,
    userName,
    setNotificationCenterOpen,
    setAccountPanelOpen,
  } = useStore(
    useShallow((s) => ({
      settings: s.settings,
      updateSettings: s.updateSettings,
      setSettingsOpen: s.setSettingsOpen,
      setFocusMode: s.setFocusMode,
      notifications: s.notifications,
      userName: s.userName,
      setNotificationCenterOpen: s.setNotificationCenterOpen,
      setAccountPanelOpen: s.setAccountPanelOpen,
    })),
  )
  const { user } = useAuthSession()
  const { status, pending } = useSyncStatus()

  const [mobileOpen, setMobileOpen] = useState(false)
  const [floatOpen, setFloatOpen] = useState(false)
  const floatRef = useRef<HTMLDivElement>(null)
  // While the first-run tour points at the open menu, a press elsewhere must not close it.
  const floatPinnedRef = useRef(false)
  const viewportKey = useSyncExternalStore(subscribeViewport, getViewportKey, () => '0x0')
  const viewport = { w: Number(viewportKey.split('x')[0]), h: Number(viewportKey.split('x')[1]) }
  const [floatCorner, setFloatCorner] = useState<FloatCorner | null>(null)
  // True once the user moved the button, so the glide to a corner is animated (but the first
  // placement on load is not).
  const [snapping, setSnapping] = useState(false)
  // Live position while dragging (px of the button's top-left corner).
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null)
  const dragRef = useRef<{
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
    lastX: number
    lastY: number
    lastT: number
    vx: number
    vy: number
  } | null>(null)
  const suppressClickRef = useRef(false)

  const position = settings.headerPosition ?? 'top'
  const floating = settings.headerFloating === true

  // Load the remembered spot; choosing another header position resets it (see readFloatSaved).
  useEffect(() => {
    if (!floating) return
    const id = requestAnimationFrame(() => setFloatCorner(readFloatSaved(position)?.corner ?? null))
    return () => cancelAnimationFrame(id)
  }, [floating, position])

  // The first-run tour asks for the floating menu to be held open while it explains the controls.
  useEffect(() => {
    const onTour = (e: Event) => {
      const open = (e as CustomEvent<boolean>).detail === true
      floatPinnedRef.current = open
      setFloatOpen(open)
    }
    window.addEventListener(ONBOARDING_HEADER_FLOAT_EVENT, onTour)
    return () => window.removeEventListener(ONBOARDING_HEADER_FLOAT_EVENT, onTour)
  }, [])

  // Floating menu: Escape or a press outside collapses it.
  useEffect(() => {
    if (!floatOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !floatPinnedRef.current) setFloatOpen(false)
    }
    const onDown = (e: PointerEvent) => {
      if (floatPinnedRef.current) return
      if (floatRef.current && e.target instanceof Node && !floatRef.current.contains(e.target)) {
        setFloatOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown, true)
    }
  }, [floatOpen])

  // Escape collapses the bottom bar.
  useEffect(() => {
    if (!mobileOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mobileOpen])

  const unreadCount = notifications.filter((n) => !n.read).length
  const avatarUrl =
    (user?.user_metadata?.avatar_url as string | undefined) ||
    (user?.user_metadata?.picture as string | undefined) ||
    null
  const initials =
    userName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() ?? '')
      .join('') || 'U'

  const isDark = settings.theme === 'dark'
  const themeLabel = isDark ? 'Switch to light' : 'Switch to dark'

  // ─── Actions (shared by the top header and the bottom bar) ──────────────────
  const openFocus = () => {
    playUiSound('click')
    setFocusMode(true)
  }
  const toggleMobileMenu = () => {
    playUiSound('click')
    setMobileOpen((open) => !open)
  }
  const openNotifications = () => {
    playUiSound('click')
    setNotificationCenterOpen(true)
  }
  const toggleTheme = () => {
    playUiSound('modeSwitch')
    updateSettings({ theme: isDark ? 'light' : 'dark' })
  }
  const openSettings = () => setSettingsOpen(true)
  const openAccount = () => {
    playUiSound('click')
    setAccountPanelOpen(true)
  }

  const mobileActions: MobileAction[] = [
    {
      key: 'focus',
      label: 'Focus',
      ariaLabel: 'Focus Mode',
      tip: 'Focus Mode',
      hotkey: 'F',
      Icon: Maximize2,
      onSelect: openFocus,
    },
    {
      key: 'notifications',
      label: 'Notifications',
      ariaLabel: unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications',
      tip: 'Notifications',
      hotkey: 'O',
      Icon: Bell,
      onSelect: openNotifications,
      badge: unreadCount,
    },
    {
      key: 'theme',
      label: isDark ? 'Light mode' : 'Dark mode',
      ariaLabel: themeLabel,
      tip: themeLabel,
      hotkey: 'T',
      Icon: isDark ? Sun : Moon,
      onSelect: toggleTheme,
      keepOpen: true,
    },
    {
      key: 'settings',
      label: 'Settings',
      ariaLabel: 'Settings',
      tip: 'Settings',
      hotkey: 'S',
      Icon: Settings,
      onSelect: openSettings,
    },
  ]

  /*
    OLD ICON (lucide `Timer` on a primary square). Kept here on purpose instead of being
    deleted: it is the reference for the previous look and an easy rollback.
    To restore it: uncomment this block, re-add `Timer` to the lucide-react import and
    replace the body of `brandLogo` with it.

    const brandLogo = (sizeClass: string) => (
      <div className={`flex items-center justify-center rounded-lg bg-primary ${sizeClass}`}>
        <Timer className="h-1/2 w-1/2 text-primary-foreground" />
      </div>
    )
  */
  // `sizeClass` lets the top header and the bottom bar use different sizes.
  const brandLogo = (sizeClass: string) => (
    <Image
      src="/favicon.png"
      alt=""
      width={32}
      height={32}
      draggable={false}
      className={`shrink-0 rounded-lg object-contain ${sizeClass}`}
    />
  )

  // ─── Pieces shared by every docked or floating layout ───────────────────────
  const iconButtons = (buttonClass: string, iconClass: string, badgeClass: string) => (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Focus Mode"
            onClick={() => {
              setFloatOpen(false)
              openFocus()
            }}
            className={buttonClass}
          >
            <Maximize2 className={iconClass} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          Focus Mode <TooltipHotkey>F</TooltipHotkey>
        </TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
            onClick={() => {
              setFloatOpen(false)
              openNotifications()
            }}
            className={`${buttonClass} relative`}
          >
            <Bell className={iconClass} />
            <UnreadBadge count={unreadCount} className={badgeClass} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          Notifications <TooltipHotkey>O</TooltipHotkey>
        </TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={themeLabel}
            onClick={toggleTheme}
            className={buttonClass}
          >
            {isDark ? <Sun className={iconClass} /> : <Moon className={iconClass} />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {themeLabel} <TooltipHotkey>T</TooltipHotkey>
        </TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Settings"
            onClick={() => {
              setFloatOpen(false)
              openSettings()
            }}
            className={buttonClass}
          >
            <Settings className={iconClass} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          Settings <TooltipHotkey>S</TooltipHotkey>
        </TooltipContent>
      </Tooltip>
    </>
  )

  const accountButton = (sizeClass: string, wrapperClass = '') => (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className={wrapperClass}>
          <AccountButton
            signedIn={!!user}
            avatarUrl={avatarUrl}
            initials={initials}
            status={status}
            pending={pending}
            onClick={() => {
              setFloatOpen(false)
              openAccount()
            }}
            className={sizeClass}
          />
        </div>
      </TooltipTrigger>
      <TooltipContent>
        Account <TooltipHotkey>A</TooltipHotkey>
      </TooltipContent>
    </Tooltip>
  )

  // Top and bottom headers share one markup; only the edge they stick to differs.
  const barHeader = (
    <header
      className={`z-40 hidden w-full border-border bg-background/80 backdrop-blur-md sm:block ${
        position === 'bottom' ? 'fixed inset-x-0 bottom-0 border-t' : 'sticky top-0 border-b'
      }`}
    >
      <div className="mx-auto max-w-7xl px-6 lg:px-8">
        <div className="flex h-14 items-center justify-between gap-2 2xl:h-16">
          <div className="flex min-w-0 items-center gap-2.5">
            {brandLogo('h-7 w-7 2xl:h-8 2xl:w-8')}
            <span className="truncate text-base font-semibold tracking-tight text-foreground 2xl:text-lg">
              PomodoroFlow
            </span>
          </div>

          <div data-tour="header-actions" className="flex shrink-0 items-center gap-1">
            {iconButtons(ICON_BUTTON_CLASS, ICON_CLASS, 'right-1 top-1 2xl:right-1.5 2xl:top-1.5')}
            {accountButton('h-7 w-7 text-[0.65rem] 2xl:h-8 2xl:w-8 2xl:text-xs', 'ml-1')}
          </div>
        </div>
      </div>
    </header>
  )

  // Left and right: a slim vertical rail. Logo on top, actions in the middle, account below.
  const sideRail = (
    <aside
      aria-label="Main"
      data-tour="header-actions"
      className={`fixed inset-y-0 z-40 hidden w-16 flex-col items-center gap-1 border-border bg-background/80 py-3 backdrop-blur-md sm:flex 2xl:w-18 ${
        position === 'left' ? 'left-0 border-r' : 'right-0 border-l'
      }`}
    >
      <div className="mb-2">{brandLogo('h-8 w-8 2xl:h-9 2xl:w-9')}</div>
      <span className="sr-only">PomodoroFlow</span>
      <div className="mt-auto flex flex-col items-center gap-1">
        {iconButtons(ICON_BUTTON_CLASS, ICON_CLASS, 'right-1 top-1 2xl:right-1.5 2xl:top-1.5')}
        {accountButton('h-8 w-8 text-xs 2xl:h-9 2xl:w-9', 'mt-1')}
      </div>
    </aside>
  )

  // Floating: a round button with the logo that can be dragged anywhere. Hover shows the name,
  // a press shows the actions. Everything is positioned from the button's own spot, so the
  // button never jumps when the panel opens.
  const floatSize = viewport.w >= 1536 ? 48 : 44
  const clampFloat = (x: number, y: number) => ({
    x: Math.min(
      Math.max(x, FLOAT_MARGIN),
      Math.max(FLOAT_MARGIN, viewport.w - floatSize - FLOAT_MARGIN),
    ),
    y: Math.min(
      Math.max(y, FLOAT_MARGIN),
      Math.max(FLOAT_MARGIN, viewport.h - floatSize - FLOAT_MARGIN),
    ),
  })
  const restCorner = floatCorner ?? defaultFloatCorner(position, viewport.w)
  // While dragging the button follows the pointer; at rest it always sits in a corner.
  const floatPos = dragPos ?? floatCornerPos(restCorner, viewport.w, viewport.h, floatSize)

  const commitCorner = (corner: FloatCorner) => {
    writeFloatSaved({ preset: position, corner })
    setSnapping(true)
    setFloatCorner(corner)
  }
  /** Corner closest to a point (the centre of the button, possibly projected by its velocity). */
  const nearestCorner = (cx: number, cy: number): FloatCorner => {
    const left = cx < viewport.w / 2
    const top = cy < viewport.h / 2
    return top ? (left ? 'tl' : 'tr') : left ? 'bl' : 'br'
  }

  // Open the panel toward the side with room; use a row when neither vertical side is tall enough.
  const spaceAbove = floatPos.y
  const spaceBelow = viewport.h - (floatPos.y + floatSize)
  const spaceLeft = floatPos.x
  const spaceRight = viewport.w - (floatPos.x + floatSize)
  const verticalPanel = Math.max(spaceAbove, spaceBelow) >= FLOAT_PANEL_LENGTH
  const panelClass = verticalPanel
    ? spaceBelow >= spaceAbove
      ? 'top-full mt-2 left-1/2 -translate-x-1/2 flex-col'
      : 'bottom-full mb-2 left-1/2 -translate-x-1/2 flex-col'
    : spaceRight >= spaceLeft
      ? 'left-full ml-2 top-1/2 -translate-y-1/2 flex-row'
      : 'right-full mr-2 top-1/2 -translate-y-1/2 flex-row'
  // The name chip goes toward the horizontal side with room.
  const labelOnLeft = spaceLeft >= spaceRight

  const onFloatPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    setSnapping(false)
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      originX: floatPos.x,
      originY: floatPos.y,
      moved: false,
      lastX: e.clientX,
      lastY: e.clientY,
      lastT: e.timeStamp,
      vx: 0,
      vy: 0,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onFloatPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current
    if (!d) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (!d.moved && Math.hypot(dx, dy) < FLOAT_DRAG_THRESHOLD) return
    if (!d.moved) {
      d.moved = true
      setFloatOpen(false)
    }
    // Smoothed pointer velocity (px/ms), used to project where a flick would land.
    const dt = e.timeStamp - d.lastT
    if (dt > 0) {
      d.vx = 0.6 * ((e.clientX - d.lastX) / dt) + 0.4 * d.vx
      d.vy = 0.6 * ((e.clientY - d.lastY) / dt) + 0.4 * d.vy
      d.lastX = e.clientX
      d.lastY = e.clientY
      d.lastT = e.timeStamp
    }
    setDragPos(clampFloat(d.originX + dx, d.originY + dy))
  }
  const endFloatDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current
    dragRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId)
    if (d?.moved) {
      // The click that follows a drag must not toggle the panel.
      suppressClickRef.current = true
      const end = clampFloat(d.originX + (e.clientX - d.startX), d.originY + (e.clientY - d.startY))
      // A pointer that stopped before release carries no flick.
      const fresh = e.timeStamp - d.lastT < 80
      const px = end.x + floatSize / 2 + (fresh ? d.vx * FLOAT_FLICK_MS : 0)
      const py = end.y + floatSize / 2 + (fresh ? d.vy * FLOAT_FLICK_MS : 0)
      commitCorner(nearestCorner(px, py))
      setDragPos(null)
    }
  }
  const onFloatKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!e.shiftKey) return
    // Shift + arrows moves the button to the neighbouring corner for keyboard users.
    const col = restCorner === 'tl' || restCorner === 'bl' ? 'l' : 'r'
    const row = restCorner === 'tl' || restCorner === 'tr' ? 't' : 'b'
    let next: FloatCorner
    if (e.key === 'ArrowLeft') next = `${row}l` as FloatCorner
    else if (e.key === 'ArrowRight') next = `${row}r` as FloatCorner
    else if (e.key === 'ArrowUp') next = `t${col}` as FloatCorner
    else if (e.key === 'ArrowDown') next = `b${col}` as FloatCorner
    else return
    e.preventDefault()
    commitCorner(next)
  }

  const floatingHeader = (
    <div
      ref={floatRef}
      style={{
        width: floatSize,
        height: floatSize,
        transform: `translate3d(${Math.round(floatPos.x)}px, ${Math.round(floatPos.y)}px, 0)`,
        // Hidden until the viewport is measured, so it never flashes in the wrong corner.
        visibility: viewport.w === 0 ? 'hidden' : 'visible',
      }}
      className={`fixed top-0 left-0 z-50 ${
        // Glide into the corner after a drag; while dragging the button follows the pointer.
        snapping && !dragPos
          ? 'transition-transform duration-260 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'
          : ''
      }`}
    >
      <div className="group/float relative size-full">
        <button
          type="button"
          aria-label={floatOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={floatOpen}
          aria-keyshortcuts="Shift+ArrowUp Shift+ArrowDown Shift+ArrowLeft Shift+ArrowRight"
          onPointerDown={onFloatPointerDown}
          onPointerMove={onFloatPointerMove}
          onPointerUp={endFloatDrag}
          onPointerCancel={endFloatDrag}
          onKeyDown={onFloatKeyDown}
          onClick={() => {
            if (suppressClickRef.current) {
              suppressClickRef.current = false
              return
            }
            playUiSound('click')
            setFloatOpen((open) => !open)
          }}
          className={`relative flex size-full touch-none cursor-grab items-center justify-center rounded-full border border-border bg-background/90 shadow-lg backdrop-blur-md transition-transform select-none hover:scale-105 focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:outline-none active:cursor-grabbing motion-reduce:transition-none ${
            floatOpen ? 'ring-2 ring-primary/40' : ''
          } ${dragPos ? 'scale-105' : ''}`}
        >
          {brandLogo('h-7 w-7 2xl:h-8 2xl:w-8')}
          {!floatOpen && unreadCount > 0 && (
            <span
              aria-hidden="true"
              className="absolute right-0 top-0 h-3 w-3 rounded-full border-2 border-background bg-primary"
            />
          )}
        </button>

        {/* Site name on hover (hover-capable devices only, never while dragging). */}
        {!floatOpen && !dragPos && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-border bg-background/90 px-3 py-1 text-xs font-semibold text-foreground opacity-0 shadow-md backdrop-blur-md transition-opacity duration-150 group-hover/float:opacity-100 group-has-focus-visible/float:opacity-100 motion-reduce:transition-none [@media(hover:none)]:hidden ${
              labelOnLeft ? 'right-full mr-3' : 'left-full ml-3'
            }`}
          >
            PomodoroFlow
          </span>
        )}

        <div
          inert={!floatOpen}
          data-tour="header-actions"
          className={`absolute flex items-center gap-1 rounded-3xl border border-border bg-background/90 p-1.5 shadow-lg backdrop-blur-md transition duration-150 motion-reduce:transition-none ${panelClass} ${
            floatOpen ? 'scale-100 opacity-100' : 'pointer-events-none scale-90 opacity-0'
          }`}
        >
          {iconButtons(
            'size-10 cursor-pointer rounded-full text-muted-foreground hover:text-foreground',
            'h-4.5 w-4.5',
            'right-1 top-1',
          )}
          {accountButton('h-8 w-8 text-xs')}
        </div>
      </div>
    </div>
  )

  return (
    <>
      {floating ? (
        floatingHeader
      ) : (
        <>
          {/* sm and up: bar (top or bottom) or side rail, as chosen in the settings. */}
          {position === 'left' || position === 'right' ? sideRail : barHeader}
        </>
      )}

      {/* ═══ Bottom bar: below sm ════════════════════════════════════════════ */}
      {/* Tap outside the bar to collapse it. */}
      {!floating && mobileOpen && (
        <div
          aria-hidden="true"
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-40 bg-background/50 backdrop-blur-[2px] sm:hidden"
        />
      )}

      {!floating && (
        <nav
          aria-label="Main"
          className="fixed inset-x-0 bottom-0 z-50 border-t border-border bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md sm:hidden"
        >
          {/* Expanding area: animates its height between 0 and its content. */}
          <div
            id={MOBILE_ACTIONS_ID}
            inert={!mobileOpen}
            className={`grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none ${
              mobileOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
            }`}
          >
            <div className="min-h-0 overflow-hidden">
              <div className="grid grid-cols-4 gap-1 border-b border-border px-2 pb-2 pt-3">
                {mobileActions.map(
                  ({ key, label, ariaLabel, tip, hotkey, Icon, onSelect, keepOpen, badge }) => (
                    <Tooltip key={key}>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label={ariaLabel}
                          onClick={() => {
                            if (!keepOpen) setMobileOpen(false)
                            onSelect()
                          }}
                          className="flex w-full min-w-0 cursor-pointer flex-col items-center gap-1 rounded-xl px-1 py-2 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:outline-none"
                        >
                          <span className="relative">
                            <Icon className="h-5 w-5" aria-hidden="true" />
                            <UnreadBadge count={badge ?? 0} className="-right-2 -top-1.5" />
                          </span>
                          {/* Font size follows the screen width (10px to 12px); long names end with "…". */}
                          <span
                            aria-hidden="true"
                            className="w-full truncate text-center text-[clamp(0.625rem,2.8vw,0.75rem)] leading-tight"
                          >
                            {label}
                          </span>
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {tip}
                        {hotkey && <TooltipHotkey>{hotkey}</TooltipHotkey>}
                      </TooltipContent>
                    </Tooltip>
                  ),
                )}
              </div>
            </div>
          </div>

          {/* Always visible row */}
          <div className="flex h-14 items-center justify-between gap-2 px-3">
            <div className="flex min-w-0 items-center">
              {brandLogo('h-8 w-8')}
              <span className="sr-only">PomodoroFlow</span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <AccountButton
                signedIn={!!user}
                avatarUrl={avatarUrl}
                initials={initials}
                status={status}
                pending={pending}
                onClick={() => {
                  setMobileOpen(false)
                  openAccount()
                }}
                className="h-8 w-8 text-[0.7rem]"
              />

              {/* Same 32px footprint as the logo and the avatar, so the three look balanced. */}
              {/* "Esc" is shown only while the menu is open, because that is when it works. */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
                    aria-expanded={mobileOpen}
                    aria-controls={MOBILE_ACTIONS_ID}
                    onClick={toggleMobileMenu}
                    className="relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border bg-secondary/60 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:outline-none"
                  >
                    {mobileOpen ? (
                      <X className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                    )}
                    {/* Hint that something is waiting inside the collapsed menu. */}
                    {!mobileOpen && unreadCount > 0 && (
                      <span
                        aria-hidden="true"
                        className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-background bg-primary"
                      />
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {mobileOpen ? 'Close menu' : 'Open menu'}
                  {mobileOpen && <TooltipHotkey>Esc</TooltipHotkey>}
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </nav>
      )}
    </>
  )
}
