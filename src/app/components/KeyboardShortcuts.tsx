import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type MouseEvent,
} from 'react'
import { useTooltipsEnabled } from './ui/tooltip'
import { createPortal } from 'react-dom'
import { Keyboard, Play, RotateCcw, Plus, Maximize2, Repeat, Command } from 'lucide-react'
import { useStore } from '../stores/useStore'
import { labelForCode, resolveShortcuts } from '../domain/shortcuts/shortcuts'
import { playUiSound } from '../lib/sounds'

interface Shortcut {
  code: string
  keys: string[]
  action: string
  description: string
  icon: ComponentType<{ className?: string }>
  combo?: boolean
}

// Clickable card: each row runs the same action as its key. Bindings come from settings (customised via the
// Command Palette); `S` / `T` stay hidden from this list per product spec.
function useShortcutRows(): Shortcut[] {
  const stored = useStore((s) => s.settings.shortcuts)
  const m = resolveShortcuts(stored)
  return [
    {
      code: m.startPause,
      keys: [labelForCode(m.startPause)],
      action: 'Start / Pause',
      description: 'Start the timer, or pause it while it is running.',
      icon: Play,
    },
    {
      code: m.reset,
      keys: [labelForCode(m.reset)],
      action: 'Reset timer',
      description: 'Reset the current session back to its full duration.',
      icon: RotateCcw,
    },
    {
      code: m.newTask,
      keys: [labelForCode(m.newTask)],
      action: 'New task',
      description: 'Jump to the task input to add a new task.',
      icon: Plus,
    },
    {
      code: m.focusMode,
      keys: [labelForCode(m.focusMode)],
      action: 'Focus mode',
      description: 'Enter or exit the distraction-free fullscreen timer.',
      icon: Maximize2,
    },
    {
      code: m.modeFocus,
      keys: [
        labelForCode(m.modeFocus),
        labelForCode(m.modeShortBreak),
        labelForCode(m.modeLongBreak),
      ],
      action: 'Switch mode',
      description: 'Jump to Focus, Short or Long Break. Click to cycle.',
      icon: Repeat,
    },
    {
      code: m.commandPalette,
      keys: [labelForCode(m.commandPalette)],
      action: 'Command palette',
      description: 'Search every action and customise your shortcuts.',
      icon: Command,
    },
  ]
}

// Clicking the "Switch mode" row cycles Focus → Short Break → Long Break → Focus,
// dispatching the key bound to the next mode so the global listener runs it.
function nextModeCode(): string {
  const s = useStore.getState()
  const m = resolveShortcuts(s.settings.shortcuts)
  if (s.mode === 'pomodoro') return m.modeShortBreak
  if (s.mode === 'shortBreak') return m.modeLongBreak
  return m.modeFocus
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd
      className="inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-border bg-secondary px-1 text-foreground sm:h-6 sm:min-w-6 sm:px-1.5 shadow-[inset_0_-1px_0_0_rgba(0,0,0,0.18)]"
      style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: '0.7rem', fontWeight: 600 }}
    >
      {children}
    </kbd>
  )
}

export function KeyboardShortcuts() {
  const SHORTCUTS = useShortcutRows()

  // One tooltip for the whole list, following the cursor (portal + position:fixed,
  // clamped to the viewport). Same approach as AchievementsPanel: it always sits at the
  // same offset from the pointer, and the position is written straight to the DOM,
  // so mouse moves never re-render.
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

  const tipItem = SHORTCUTS.find((s) => s.action === tipId) ?? null

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex min-w-0 items-center gap-2">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10">
          <Keyboard className="h-3.5 w-3.5 text-primary" />
        </div>
        <h3
          className="min-w-0 truncate text-foreground"
          style={{ fontWeight: 600, fontSize: '0.9375rem' }}
        >
          Keyboard Shortcuts
        </h3>
      </div>

      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {SHORTCUTS.map(({ code, keys, action, icon: Icon, combo }) => (
          <button
            type="button"
            key={action}
            onMouseEnter={(e) => {
              setTipId(action)
              setHovered(true)
              trackMouse(e)
              playUiSound('hover')
            }}
            onMouseMove={trackMouse}
            onMouseLeave={() => setHovered(false)}
            onClick={(e) => {
              e.currentTarget.blur()
              // Same path as pressing the key: the global shortcut listener runs it.
              const c = action === 'Switch mode' ? nextModeCode() : code
              window.dispatchEvent(new KeyboardEvent('keydown', { code: c, bubbles: true }))
            }}
            // Same hover language as AchievementsPanel: lift via translate (no layout shift),
            // primary border, background tint and soft shadow.
            className={[
              'group flex w-full cursor-pointer text-left items-center justify-between gap-3 rounded-lg border border-border/60 bg-secondary/30 px-3 py-2',
              'transition-[translate,box-shadow,border-color,background-color] duration-200 ease-out',
              'hover:-translate-y-0.5 hover:border-primary/30 hover:bg-secondary/60 hover:shadow-md',
              'motion-reduce:transition-none motion-reduce:hover:translate-y-0',
            ].join(' ')}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" />
              <span
                className="truncate text-foreground"
                style={{ fontSize: '0.8125rem', fontWeight: 500 }}
              >
                {action}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
              {keys.map((k, i) => (
                <span key={`${k}-${i}`} className="flex items-center gap-0.5 sm:gap-1">
                  {i > 0 && (
                    // Separators hide on very narrow cards so "1 / 2 / 3" stays compact.
                    <span
                      className="hidden text-muted-foreground/50 min-[360px]:inline"
                      style={{ fontSize: '0.65rem' }}
                    >
                      {combo ? '+' : '/'}
                    </span>
                  )}
                  <Kbd>{k}</Kbd>
                </span>
              ))}
            </div>
          </button>
        ))}
      </div>

      {mounted &&
        tooltipsEnabled &&
        createPortal(
          // Outer element = position only; inner = fade/scale (separate transforms).
          <div
            ref={tipRef}
            role="tooltip"
            aria-hidden={!hovered}
            className="pointer-events-none fixed left-0 top-0 z-9999 w-48 max-w-[calc(100vw-1.5rem)] [@media(hover:none)]:hidden"
          >
            <div
              className={`origin-top-left rounded-lg border border-border bg-popover p-2.5 text-popover-foreground shadow-md transition-[opacity,scale] duration-150 ease-out motion-reduce:transition-none ${
                hovered && tipItem ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
              }`}
            >
              {tipItem && (
                <>
                  <div className="flex items-start gap-2">
                    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary/15">
                      <tipItem.icon className="h-3 w-3 text-primary" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="min-w-0 truncate text-xs font-semibold text-foreground">
                        {tipItem.action}
                      </p>
                      <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">
                        {tipItem.description}
                      </p>
                    </div>
                  </div>

                  <dl className="mt-2 border-t border-border pt-2">
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <dt className="text-muted-foreground">
                        {tipItem.keys.length > 1 ? 'Shortcuts' : 'Shortcut'}
                      </dt>
                      <dd className="flex items-center gap-1">
                        {tipItem.keys.map((k, i) => (
                          <span key={`${k}-${i}`} className="flex items-center gap-1">
                            {i > 0 && (
                              <span
                                className="text-muted-foreground/50"
                                style={{ fontSize: '0.65rem' }}
                              >
                                {tipItem.combo ? '+' : '/'}
                              </span>
                            )}
                            <Kbd>{k}</Kbd>
                          </span>
                        ))}
                      </dd>
                    </div>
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
