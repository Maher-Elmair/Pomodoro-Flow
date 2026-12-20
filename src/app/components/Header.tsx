import { useEffect, useState } from 'react'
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

// ═════════════════════════════════════════════════════════════════════════════
// Constants
// ═════════════════════════════════════════════════════════════════════════════

// Icon buttons of the top header (sm and up). They grow slightly on very large screens.
const ICON_BUTTON_CLASS =
  'h-8 w-8 cursor-pointer rounded-lg text-muted-foreground hover:text-foreground 2xl:h-9 2xl:w-9'
const ICON_CLASS = 'h-4 w-4 2xl:h-4.5 2xl:w-4.5'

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

  return (
    <>
      {/* ═══ Top header: sm and up ═══════════════════════════════════════════ */}
      <header className="sticky top-0 z-40 hidden w-full border-b border-border bg-background/80 backdrop-blur-md sm:block">
        <div className="mx-auto max-w-7xl px-6 lg:px-8">
          <div className="flex h-14 items-center justify-between gap-2 2xl:h-16">
            <div className="flex min-w-0 items-center gap-2.5">
              {brandLogo('h-7 w-7 2xl:h-8 2xl:w-8')}
              <span className="truncate text-base font-semibold tracking-tight text-foreground 2xl:text-lg">
                PomodoroFlow
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Focus Mode"
                    onClick={openFocus}
                    className={ICON_BUTTON_CLASS}
                  >
                    <Maximize2 className={ICON_CLASS} />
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
                    aria-label={
                      unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'
                    }
                    onClick={openNotifications}
                    className={`${ICON_BUTTON_CLASS} relative`}
                  >
                    <Bell className={ICON_CLASS} />
                    <UnreadBadge
                      count={unreadCount}
                      className="right-1 top-1 2xl:right-1.5 2xl:top-1.5"
                    />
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
                    className={ICON_BUTTON_CLASS}
                  >
                    {isDark ? <Sun className={ICON_CLASS} /> : <Moon className={ICON_CLASS} />}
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
                    onClick={openSettings}
                    className={ICON_BUTTON_CLASS}
                  >
                    <Settings className={ICON_CLASS} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  Settings <TooltipHotkey>S</TooltipHotkey>
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="ml-1">
                    <AccountButton
                      signedIn={!!user}
                      avatarUrl={avatarUrl}
                      initials={initials}
                      status={status}
                      pending={pending}
                      onClick={openAccount}
                      className="h-7 w-7 text-[0.65rem] 2xl:h-8 2xl:w-8 2xl:text-xs"
                    />
                  </div>
                </TooltipTrigger>
                <TooltipContent>
                  Account <TooltipHotkey>A</TooltipHotkey>
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </div>
      </header>

      {/* ═══ Bottom bar: below sm ════════════════════════════════════════════ */}
      {/* Tap outside the bar to collapse it. */}
      {mobileOpen && (
        <div
          aria-hidden="true"
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-40 bg-background/50 backdrop-blur-[2px] sm:hidden"
        />
      )}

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
                      {tip} <TooltipHotkey>{hotkey}</TooltipHotkey>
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
    </>
  )
}
