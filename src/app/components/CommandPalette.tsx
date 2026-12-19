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
import { toast } from 'sonner'
import { useStore } from '../stores/useStore'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from './ui/command'
import { DialogClose } from './ui/dialog'
import { Button } from './ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip'
import {
  Timer,
  Coffee,
  Moon,
  Settings,
  Maximize2,
  Plus,
  Sun,
  Pencil,
  RotateCcw,
  Command,
  Bell,
  User,
  X,
  MousePointerClick,
} from 'lucide-react'
import {
  SHORTCUT_LABELS,
  bindShortcut,
  labelForCode,
  resolveShortcuts,
  type ShortcutAction,
} from '../domain/shortcuts/shortcuts'

type IconType = ComponentType<{ className?: string }>

// ─── Layout notes ─────────────────────────────────────────────────────────────
// Every row is: icon (shrink-0) · label (min-w-0 flex-1 truncate) · key (shrink-0).
// The list is a CSS container (`@container`), so rows react to the palette's width, not the
// screen width. On very small widths the label is the only part that gives way and it is cut
// with "…"; below 15rem the pencil is hidden, below 11rem the key is hidden as well.
// The full text is in the tooltip (mouse / pen / keyboard focus). Touch screens never show it.
//
// Tooltip: one for the whole palette, following the cursor (same method as SettingsDrawer:
// portal + position:fixed, clamped to the viewport, position written straight to the DOM).
// Any element with `data-tip="kind:id"` gets one. The close button uses the Radix tooltip.

interface TipData {
  icon: IconType
  title: string
  badge?: { label: string; on: boolean }
  description?: string
  /** Small line at the bottom, for example "Click to apply" */
  hint?: string
}

// Tooltip description: at most three lines, then "…".
const TIP_DESCRIPTION_STYLE: CSSProperties = {
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: 3,
  overflow: 'hidden',
}

// The tooltip key of the element under the pointer / focus: the nearest `data-tip` ancestor.
function tipKeyOf(target: EventTarget): string | null {
  if (!(target instanceof Element)) return null
  return target.closest<HTMLElement>('[data-tip]')?.dataset.tip ?? null
}

function Key({
  code,
  action,
  capturing,
  onEdit,
}: {
  code: string
  action: ShortcutAction
  capturing: ShortcutAction | null
  onEdit: (a: ShortcutAction) => void
}) {
  if (capturing === action) {
    return (
      <span
        className="ml-auto shrink-0 whitespace-nowrap pl-2 text-primary"
        style={{ fontSize: '0.7rem' }}
      >
        Press a key…
      </span>
    )
  }
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
      <kbd
        data-tip={`key:${action}`}
        className="hidden max-w-20 truncate rounded border border-border bg-secondary px-1.5 py-0.5 text-muted-foreground @[11rem]:inline-block"
        style={{ fontSize: '0.65rem' }}
      >
        {labelForCode(code)}
      </kbd>
      <button
        type="button"
        data-tip={`edit:${action}`}
        aria-label={`Change shortcut for ${SHORTCUT_LABELS[action]}`}
        className="hidden shrink-0 cursor-pointer rounded-md p-1 text-muted-foreground/70 transition-colors duration-150 hover:bg-foreground/10 hover:text-primary active:bg-foreground/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:p-1.5 @[15rem]:inline-flex"
        onPointerDown={(e) => {
          e.preventDefault()
          e.stopPropagation()
        }}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onEdit(action)
        }}
      >
        <Pencil className="h-3 w-3" />
      </button>
    </span>
  )
}

export function CommandPalette() {
  const {
    isCommandPaletteOpen,
    setCommandPaletteOpen,
    setSettingsOpen,
    setNotificationCenterOpen,
    setAccountPanelOpen,
    setFocusMode,
    requestStart,
    isRunning,
    setMode,
    updateSettings,
    settings,
    resetTimer,
  } = useStore(
    useShallow((s) => ({
      isCommandPaletteOpen: s.isCommandPaletteOpen,
      setCommandPaletteOpen: s.setCommandPaletteOpen,
      setSettingsOpen: s.setSettingsOpen,
      setNotificationCenterOpen: s.setNotificationCenterOpen,
      setAccountPanelOpen: s.setAccountPanelOpen,
      setFocusMode: s.setFocusMode,
      requestStart: s.requestStart,
      isRunning: s.isRunning,
      setMode: s.setMode,
      updateSettings: s.updateSettings,
      settings: s.settings,
      resetTimer: s.resetTimer,
    })),
  )
  const map = resolveShortcuts(settings.shortcuts)
  const [capturing, setCapturing] = useState<ShortcutAction | null>(null)

  // ---------- Tooltip ----------
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  )
  const [hovered, setHovered] = useState(false)
  const [tipId, setTipId] = useState<string | null>(null)
  const lastPos = useRef({ x: 0, y: 0 })
  const tipRef = useRef<HTMLDivElement>(null)

  // Closing the palette cancels any capture in progress (nothing is saved) and clears a stale
  // tooltip (no mouseleave fires when the content unmounts). Adjusting state while rendering
  // is the supported way to do this (no setState in an effect).
  const [prevOpen, setPrevOpen] = useState(isCommandPaletteOpen)
  if (prevOpen !== isCommandPaletteOpen) {
    setPrevOpen(isCommandPaletteOpen)
    if (!isCommandPaletteOpen) {
      setCapturing(null)
      setHovered(false)
    }
  }
  const tipVisible = hovered && isCommandPaletteOpen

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
  }, [placeTip, tipVisible, tipId, mounted, settings, isRunning])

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

  // Event delegation on a `display: contents` wrapper: any element with `data-tip="key"` gets a
  // tooltip. It closes when the pointer leaves the wrapper.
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

  const handleOut = (e: MouseEvent) => {
    if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) {
      setHovered(false)
    }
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

  const dark = settings.theme === 'dark'

  const commandInfo = (
    a: ShortcutAction,
  ): { icon: IconType; title: string; description: string } => {
    switch (a) {
      case 'startPause':
        return {
          icon: Timer,
          title: isRunning ? 'Pause Timer' : 'Start Timer',
          description: 'Start or pause the current countdown.',
        }
      case 'reset':
        return {
          icon: RotateCcw,
          title: 'Reset Timer',
          description: 'Go back to the start of the current session.',
        }
      case 'modeFocus':
        return {
          icon: Timer,
          title: 'Switch to Focus Mode',
          description: 'Change the timer to a focus session.',
        }
      case 'modeShortBreak':
        return {
          icon: Coffee,
          title: 'Switch to Short Break',
          description: 'Change the timer to a short break.',
        }
      case 'modeLongBreak':
        return {
          icon: Moon,
          title: 'Switch to Long Break',
          description: 'Change the timer to a long break.',
        }
      case 'newTask':
        return {
          icon: Plus,
          title: 'Create New Task',
          description: 'Open the form to add a task.',
        }
      case 'focusMode':
        return {
          icon: Maximize2,
          title: 'Enter Focus Mode',
          description: 'Full-screen view with no distractions.',
        }
      case 'openSettings':
        return {
          icon: Settings,
          title: 'Open Settings',
          description: 'Timer, automation, sound and data options.',
        }
      case 'commandPalette':
        return {
          icon: Command,
          title: 'Command Palette',
          description: 'Search and run any command from here.',
        }
      case 'toggleTheme':
        return {
          icon: dark ? Sun : Moon,
          title: `Toggle ${dark ? 'Light' : 'Dark'} Mode`,
          description: 'Switch between the light and dark theme.',
        }
      case 'notifications':
        return {
          icon: Bell,
          title: 'Open Notifications',
          description: 'Recent session, break, task and goal alerts.',
        }
      case 'account':
        return {
          icon: User,
          title: 'Open Account',
          description: 'Profile, sign-in and cloud sync options.',
        }
    }
  }

  const buildTip = (key: string): TipData | null => {
    const sep = key.indexOf(':')
    const kind = sep === -1 ? key : key.slice(0, sep)
    const action = (sep === -1 ? '' : key.slice(sep + 1)) as ShortcutAction
    if (!(action in map)) return null
    const info = commandInfo(action)

    switch (kind) {
      case 'cmd':
        return {
          ...info,
          badge: { label: labelForCode(map[action]), on: true },
          hint: 'Click or press Enter',
        }
      case 'key':
        return {
          icon: info.icon,
          title: `${SHORTCUT_LABELS[action]} shortcut`,
          badge: { label: labelForCode(map[action]), on: true },
          description: 'Press this key to run the command without opening the palette.',
          hint: 'Use the pencil to change it',
        }
      case 'edit':
        return {
          icon: Pencil,
          title: 'Change shortcut',
          description: `Pick a new key for "${SHORTCUT_LABELS[action]}". Esc cancels.`,
          hint: 'Click, then press a key',
        }
      default:
        return null
    }
  }

  const tipItem = tipId ? buildTip(tipId) : null

  // Capture the next key press for the selected action. Runs in the capture
  // phase so the key's normal action (and cmdk navigation) never fires.
  useEffect(() => {
    if (!capturing) return
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.code === 'Escape') {
        setCapturing(null)
        toast('Shortcut change cancelled', { duration: 1400 })
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey) {
        toast.error('Use a single key without Ctrl, Alt or Cmd.')
        return
      }
      const current = resolveShortcuts(useStore.getState().settings.shortcuts)
      const res = bindShortcut(current, capturing, e.code)
      if (!res.ok) {
        toast.error(res.reason)
        return
      }
      updateSettings({ shortcuts: res.map })
      toast.success(`${SHORTCUT_LABELS[capturing]} → ${labelForCode(e.code)}`)
      setCapturing(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [capturing, updateSettings])

  // Keyboard shortcut (default: A) opens the account panel. It is ignored while typing, with
  // Ctrl/Alt/Cmd held, or while a dialog / panel is open (so it never stacks on top of one).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      const t = e.target
      if (
        t instanceof HTMLElement &&
        (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))
      )
        return
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      if (e.code !== resolveShortcuts(useStore.getState().settings.shortcuts).account) return
      e.preventDefault()
      setAccountPanelOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setAccountPanelOpen])

  // Called when the custom close button mounts: hides the dialog's own close button (a direct
  // child of the dialog content) so only one X is shown.
  const hideBuiltInClose = useCallback((el: HTMLButtonElement | null) => {
    el?.closest('[role="dialog"]')
      ?.querySelectorAll<HTMLElement>(':scope > button:not([data-custom-close])')
      .forEach((b) => {
        b.style.display = 'none'
      })
  }, [])

  const run = useCallback(
    (fn: () => void) => {
      setCommandPaletteOpen(false)
      setTimeout(fn, 100)
    },
    [setCommandPaletteOpen],
  )

  return (
    <CommandDialog open={isCommandPaletteOpen} onOpenChange={setCommandPaletteOpen}>
      {/* Custom close button with a tooltip. It sits above the input (z-10). DialogClose
          triggers onOpenChange(false). The dialog's built-in close button is hidden by
          hideBuiltInClose (CommandDialog has no prop for that). */}
      <TooltipProvider delayDuration={200}>
        <Tooltip>
          <TooltipTrigger asChild>
            <DialogClose asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                ref={hideBuiltInClose}
                data-custom-close
                aria-label="Close (Esc)"
                className="absolute inset-e-2 top-1 z-10 size-7 cursor-pointer rounded-full text-muted-foreground"
              >
                <X className="size-4" aria-hidden />
              </Button>
            </DialogClose>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="z-100 flex items-center gap-2">
            <span>Close</span>
            <kbd className="rounded border border-border/60 bg-muted/20 px-1.5 py-0.5 font-mono text-[10px] leading-none">
              Esc
            </kbd>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>

      <div
        className="contents"
        onMouseOver={handleOver}
        onMouseMove={handleMove}
        onMouseOut={handleOut}
        onFocus={handleFocus}
        onBlur={() => setHovered(false)}
      >
        <CommandInput
          className="pe-10 text-ellipsis placeholder:text-ellipsis"
          placeholder={
            capturing
              ? `Press a new key for "${SHORTCUT_LABELS[capturing]}" — Esc to cancel`
              : 'Type a command or search…'
          }
        />
        {capturing && (
          <div
            role="status"
            aria-live="polite"
            className="mx-2 mt-2 line-clamp-2 min-w-0 rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-foreground wrap-anywhere"
            style={{ fontSize: '0.8rem' }}
          >
            Press the new key for{' '}
            <span style={{ fontWeight: 600 }}>{SHORTCUT_LABELS[capturing]}</span>… (Esc to cancel)
          </div>
        )}
        <CommandList className="@container max-h-[60dvh] **:[[cmdk-group-heading]]:truncate [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border hover:[&::-webkit-scrollbar-thumb]:bg-muted-foreground/40 scrollbar-thin [scrollbar-color:var(--color-border)_transparent]">
          <CommandEmpty>No results found.</CommandEmpty>

          <CommandGroup heading="Timer">
            <CommandItem data-tip="cmd:startPause" onSelect={() => run(() => requestStart())}>
              <Timer className="mr-2 h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                {isRunning ? 'Pause Timer' : 'Start Timer'}
              </span>
              <Key
                code={map.startPause}
                action="startPause"
                capturing={capturing}
                onEdit={setCapturing}
              />
            </CommandItem>
            <CommandItem data-tip="cmd:reset" onSelect={() => run(() => resetTimer())}>
              <RotateCcw className="mr-2 h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">Reset Timer</span>
              <Key code={map.reset} action="reset" capturing={capturing} onEdit={setCapturing} />
            </CommandItem>
            <CommandItem data-tip="cmd:modeFocus" onSelect={() => run(() => setMode('pomodoro'))}>
              <Timer className="mr-2 h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">Switch to Focus Mode</span>
              <Key
                code={map.modeFocus}
                action="modeFocus"
                capturing={capturing}
                onEdit={setCapturing}
              />
            </CommandItem>
            <CommandItem
              data-tip="cmd:modeShortBreak"
              onSelect={() => run(() => setMode('shortBreak'))}
            >
              <Coffee className="mr-2 h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">Switch to Short Break</span>
              <Key
                code={map.modeShortBreak}
                action="modeShortBreak"
                capturing={capturing}
                onEdit={setCapturing}
              />
            </CommandItem>
            <CommandItem
              data-tip="cmd:modeLongBreak"
              onSelect={() => run(() => setMode('longBreak'))}
            >
              <Moon className="mr-2 h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">Switch to Long Break</span>
              <Key
                code={map.modeLongBreak}
                action="modeLongBreak"
                capturing={capturing}
                onEdit={setCapturing}
              />
            </CommandItem>
          </CommandGroup>

          <CommandSeparator />

          <CommandGroup heading="Tasks">
            <CommandItem
              data-tip="cmd:newTask"
              onSelect={() => run(() => document.dispatchEvent(new CustomEvent('open-add-task')))}
            >
              <Plus className="mr-2 h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">Create New Task</span>
              <Key
                code={map.newTask}
                action="newTask"
                capturing={capturing}
                onEdit={setCapturing}
              />
            </CommandItem>
          </CommandGroup>

          <CommandSeparator />

          <CommandGroup heading="Navigation">
            <CommandItem data-tip="cmd:focusMode" onSelect={() => run(() => setFocusMode(true))}>
              <Maximize2 className="mr-2 h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">Enter Focus Mode</span>
              <Key
                code={map.focusMode}
                action="focusMode"
                capturing={capturing}
                onEdit={setCapturing}
              />
            </CommandItem>
            <CommandItem
              data-tip="cmd:openSettings"
              onSelect={() => run(() => setSettingsOpen(true))}
            >
              <Settings className="mr-2 h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">Open Settings</span>
              <Key
                code={map.openSettings}
                action="openSettings"
                capturing={capturing}
                onEdit={setCapturing}
              />
            </CommandItem>
            <CommandItem
              value="notifications"
              data-tip="cmd:notifications"
              onSelect={() => run(() => setNotificationCenterOpen(true))}
            >
              <Bell className="mr-2 h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">Open Notifications</span>
              <Key
                code={map.notifications}
                action="notifications"
                capturing={capturing}
                onEdit={setCapturing}
              />
            </CommandItem>
            <CommandItem
              value="account"
              data-tip="cmd:account"
              onSelect={() => run(() => setAccountPanelOpen(true))}
            >
              <User className="mr-2 h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">Open Account</span>
              <Key
                code={map.account}
                action="account"
                capturing={capturing}
                onEdit={setCapturing}
              />
            </CommandItem>
            <CommandItem
              value="command palette"
              data-tip="cmd:commandPalette"
              onSelect={() => setCommandPaletteOpen(false)}
            >
              <Command className="mr-2 h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">Command Palette</span>
              <Key
                code={map.commandPalette}
                action="commandPalette"
                capturing={capturing}
                onEdit={setCapturing}
              />
            </CommandItem>
          </CommandGroup>

          <CommandSeparator />

          <CommandGroup heading="Appearance">
            <CommandItem
              data-tip="cmd:toggleTheme"
              onSelect={() =>
                run(() => {
                  const next = dark ? 'light' : 'dark'
                  updateSettings({ theme: next })
                  document.documentElement.classList.toggle('dark', next === 'dark')
                })
              }
            >
              {dark ? (
                <Sun className="mr-2 h-4 w-4 shrink-0" />
              ) : (
                <Moon className="mr-2 h-4 w-4 shrink-0" />
              )}
              <span className="min-w-0 flex-1 truncate">Toggle {dark ? 'Light' : 'Dark'} Mode</span>
              <Key
                code={map.toggleTheme}
                action="toggleTheme"
                capturing={capturing}
                onEdit={setCapturing}
              />
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </div>

      {mounted &&
        createPortal(
          // Outer element = position only; inner = fade/scale (separate transforms).
          // z-100 keeps it above the dialog and its overlay.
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
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/15">
                      <tipItem.icon className="h-3.5 w-3.5 text-primary" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="min-w-0 truncate text-xs font-semibold text-foreground">
                          {tipItem.title}
                        </p>
                        {tipItem.badge && (
                          <kbd className="inline-flex max-w-[45%] shrink-0 items-center truncate rounded-sm bg-primary/10 px-1 py-0.5 font-mono text-[10px] font-medium tabular-nums text-primary">
                            {tipItem.badge.label}
                          </kbd>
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
                      <MousePointerClick className="h-3 w-3 shrink-0" aria-hidden />
                      <span className="min-w-0 truncate">{tipItem.hint}</span>
                    </p>
                  )}
                </>
              )}
            </div>
          </div>,
          document.body,
        )}
    </CommandDialog>
  )
}
