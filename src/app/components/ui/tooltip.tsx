'use client'

/**
 * Single tooltip implementation for the whole app.
 *
 * Behaviour:
 *  - Opens only after the mouse really moves over the trigger (never from a stationary
 *    pointer, and never from a programmatic focus such as a dialog focusing its close button).
 *  - Follows the cursor, stays inside the viewport and flips when it would overflow.
 *  - Keyboard users get it on Tab focus, anchored to the element.
 *  - Never opens on touch input.
 *  - Closes on leave, press, scroll, resize, window blur and Escape.
 *  - Can be switched off globally through `TooltipProvider enabled={false}`.
 *
 * The public API (Tooltip, TooltipTrigger, TooltipContent, TooltipProvider) is kept so call
 * sites do not change.
 */

import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { createPortal } from 'react-dom'

import { cn } from './utils'

type Side = 'top' | 'right' | 'bottom' | 'left'

/** Delay before the first tooltip opens; later ones open instantly for a short while. */
const OPEN_DELAY_MS = 150
const WARM_WINDOW_MS = 400
/** Fade duration; the node stays mounted this long after closing. */
const FADE_MS = 150
/** A focus counts as keyboard focus only when Tab was pressed this recently. */
const TAB_FOCUS_WINDOW_MS = 200
const CURSOR_OFFSET_X = 14
const CURSOR_OFFSET_Y = 18
const VIEWPORT_MARGIN = 8

/* -------------------------------------------------------------------------- */
/*  Module state shared by every tooltip                                      */
/* -------------------------------------------------------------------------- */

let lastCloseAt = 0
let lastTabAt = 0
let keyListenerInstalled = false

function installKeyListener() {
  if (keyListenerInstalled || typeof document === 'undefined') return
  keyListenerInstalled = true
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Tab') lastTabAt = performance.now()
    },
    true,
  )
}

/* -------------------------------------------------------------------------- */
/*  Contexts                                                                  */
/* -------------------------------------------------------------------------- */

const EnabledContext = React.createContext(true)

interface TooltipContextValue {
  open: boolean
  contentId: string
  mode: 'cursor' | 'element'
  trigger: HTMLElement | null
  setTrigger: (el: HTMLElement | null) => void
  setOpen: (next: boolean) => void
  setMode: (mode: 'cursor' | 'element') => void
  /** Remember the cursor position and ask the content to follow it. */
  movePointer: (x: number, y: number) => void
  getPointer: () => { x: number; y: number }
  /** The content registers its placement function here while it is open. */
  setPlacer: (fn: (() => void) | null) => void
}

const TooltipContext = React.createContext<TooltipContextValue | null>(null)

function useTooltipContext(): TooltipContextValue {
  const ctx = React.useContext(TooltipContext)
  if (!ctx) throw new Error('Tooltip parts must be rendered inside <Tooltip>')
  return ctx
}

/* -------------------------------------------------------------------------- */
/*  Provider                                                                  */
/* -------------------------------------------------------------------------- */

interface TooltipProviderProps {
  children?: React.ReactNode
  /** Set to false to disable every tooltip below this provider. */
  enabled?: boolean
}

function TooltipProvider({ children, enabled = true }: TooltipProviderProps) {
  const parentEnabled = React.useContext(EnabledContext)
  return (
    <EnabledContext.Provider value={parentEnabled && enabled}>{children}</EnabledContext.Provider>
  )
}

/* -------------------------------------------------------------------------- */
/*  Root                                                                      */
/* -------------------------------------------------------------------------- */

interface TooltipProps {
  children?: React.ReactNode
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
}

function Tooltip({ children, open: openProp, defaultOpen = false, onOpenChange }: TooltipProps) {
  const enabled = React.useContext(EnabledContext)
  const [innerOpen, setInnerOpen] = React.useState(defaultOpen)
  const [mode, setMode] = React.useState<'cursor' | 'element'>('cursor')
  const [trigger, setTrigger] = React.useState<HTMLElement | null>(null)
  const contentId = React.useId()
  const pointerRef = React.useRef({ x: 0, y: 0 })
  const placerRef = React.useRef<(() => void) | null>(null)

  const controlled = openProp !== undefined
  const open = enabled && (controlled ? openProp : innerOpen)

  // Switching the setting off while a tooltip is showing closes it right away.
  if (!enabled && innerOpen) setInnerOpen(false)

  const setOpen = React.useCallback(
    (next: boolean) => {
      if (!controlled) setInnerOpen(next)
      onOpenChange?.(next)
    },
    [controlled, onOpenChange],
  )

  const movePointer = React.useCallback((x: number, y: number) => {
    pointerRef.current = { x, y }
    placerRef.current?.()
  }, [])
  const getPointer = React.useCallback(() => pointerRef.current, [])
  const setPlacer = React.useCallback((fn: (() => void) | null) => {
    placerRef.current = fn
  }, [])

  const value = React.useMemo<TooltipContextValue>(
    () => ({
      open,
      contentId,
      mode,
      trigger,
      setTrigger,
      setOpen,
      setMode,
      movePointer,
      getPointer,
      setPlacer,
    }),
    [open, contentId, mode, trigger, setOpen, movePointer, getPointer, setPlacer],
  )

  return <TooltipContext.Provider value={value}>{children}</TooltipContext.Provider>
}

/* -------------------------------------------------------------------------- */
/*  Trigger                                                                   */
/* -------------------------------------------------------------------------- */

interface TooltipTriggerProps extends React.HTMLAttributes<HTMLElement> {
  asChild?: boolean
}

function TooltipTrigger({ asChild = false, ...rest }: TooltipTriggerProps) {
  const { open, setOpen, setMode, contentId, trigger, setTrigger, movePointer } =
    useTooltipContext()
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  React.useEffect(() => installKeyListener(), [])

  const clearTimer = React.useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const close = React.useCallback(() => {
    clearTimer()
    if (open) {
      lastCloseAt = performance.now()
      setOpen(false)
    }
  }, [clearTimer, open, setOpen])

  // Clear a pending open when the trigger unmounts.
  React.useEffect(() => clearTimer, [clearTimer])

  // While open: follow the cursor, and close on anything that makes the tip stale.
  React.useEffect(() => {
    if (!open) return
    const onMove = (e: PointerEvent) => {
      // The trigger can disappear or move away without a leave event (re-render, layout shift).
      if (trigger && e.target instanceof Node && !trigger.contains(e.target)) {
        close()
        return
      }
      movePointer(e.clientX, e.clientY)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('pointermove', onMove, { passive: true })
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerdown', close, true)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
    }
  }, [open, close, trigger, movePointer])

  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'touch') return
    movePointer(e.clientX, e.clientY)
    if (open) return
    // A pressed button means a drag or a click in progress, not a hover.
    if (e.buttons !== 0) return
    if (timerRef.current) return
    setMode('cursor')
    if (performance.now() - lastCloseAt < WARM_WINDOW_MS) {
      setOpen(true)
      return
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      setOpen(true)
    }, OPEN_DELAY_MS)
  }

  const onFocus = (e: React.FocusEvent<HTMLElement>) => {
    // Only a Tab press opens it. Focus moved by code (a dialog focusing its first
    // control, focus restore after closing) must never show a tooltip.
    if (performance.now() - lastTabAt > TAB_FOCUS_WINDOW_MS) return
    if (!e.currentTarget.matches(':focus-visible')) return
    setMode('element')
    setOpen(true)
  }

  const Comp = asChild ? Slot : 'span'

  return (
    <Comp
      {...rest}
      ref={setTrigger}
      aria-describedby={open ? contentId : undefined}
      data-state={open ? 'open' : 'closed'}
      onPointerMove={onPointerMove}
      onPointerLeave={close}
      onPointerDown={close}
      onClick={close}
      onFocus={onFocus}
      onBlur={close}
    />
  )
}

/* -------------------------------------------------------------------------- */
/*  Content                                                                   */
/* -------------------------------------------------------------------------- */

interface TooltipContentProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Preferred side when the tooltip is anchored to the element (keyboard focus). */
  side?: Side
  /** Kept for call-site compatibility; positioning is handled internally. */
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
  collisionPadding?: number
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }

const TooltipContent = React.forwardRef<HTMLDivElement, TooltipContentProps>(
  (
    {
      className,
      children,
      side = 'top',
      /* eslint-disable @typescript-eslint/no-unused-vars -- accepted only for API compatibility */
      align,
      sideOffset,
      collisionPadding,
      /* eslint-enable @typescript-eslint/no-unused-vars */
      style,
      ...props
    },
    forwardedRef,
  ) => {
    const { open, contentId, mode, trigger, getPointer, setPlacer } = useTooltipContext()
    const elRef = React.useRef<HTMLDivElement | null>(null)

    const place = React.useCallback(() => {
      const el = elRef.current
      if (!el) return
      const vw = document.documentElement.clientWidth
      const vh = window.innerHeight
      const w = el.offsetWidth
      const h = el.offsetHeight
      let x: number
      let y: number

      if (mode === 'element' && trigger) {
        const r = trigger.getBoundingClientRect()
        const gap = 8
        const fits: Record<Side, boolean> = {
          top: r.top - gap - h >= VIEWPORT_MARGIN,
          bottom: r.bottom + gap + h <= vh - VIEWPORT_MARGIN,
          left: r.left - gap - w >= VIEWPORT_MARGIN,
          right: r.right + gap + w <= vw - VIEWPORT_MARGIN,
        }
        const use: Side = fits[side] ? side : fits[OPPOSITE[side]] ? OPPOSITE[side] : side
        if (use === 'top' || use === 'bottom') {
          x = r.left + r.width / 2 - w / 2
          y = use === 'top' ? r.top - gap - h : r.bottom + gap
        } else {
          x = use === 'left' ? r.left - gap - w : r.right + gap
          y = r.top + r.height / 2 - h / 2
        }
      } else {
        const { x: px, y: py } = getPointer()
        x = px + CURSOR_OFFSET_X
        y = py + CURSOR_OFFSET_Y
        // Flip to the other side of the cursor instead of overflowing the viewport.
        if (x + w > vw - VIEWPORT_MARGIN) x = px - CURSOR_OFFSET_X - w
        if (y + h > vh - VIEWPORT_MARGIN) y = py - 12 - h
      }

      x = clamp(x, VIEWPORT_MARGIN, vw - w - VIEWPORT_MARGIN)
      y = clamp(y, VIEWPORT_MARGIN, vh - h - VIEWPORT_MARGIN)
      el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`
      el.style.visibility = 'visible'
    }, [mode, side, trigger, getPointer])

    // Mount on open, fade in on the next frame, fade out and unmount after FADE_MS.
    const [present, setPresent] = React.useState(open)
    const [entered, setEntered] = React.useState(false)
    if (open && !present) setPresent(true)
    const shown = open && entered

    React.useEffect(() => {
      if (!open) return
      const id = requestAnimationFrame(() => setEntered(true))
      return () => {
        cancelAnimationFrame(id)
        setEntered(false)
      }
    }, [open])

    React.useEffect(() => {
      if (open || !present) return
      const id = setTimeout(() => setPresent(false), FADE_MS)
      return () => clearTimeout(id)
    }, [open, present])

    React.useLayoutEffect(() => {
      if (!open || !present) return
      setPlacer(place)
      place()
      return () => setPlacer(null)
    }, [open, present, place, setPlacer])

    if (!present || typeof document === 'undefined') return null

    // Same card as the hover cards in Session History, Today, Goals and Achievements:
    // the outer node only positions, the inner one fades and scales.
    return createPortal(
      <div
        ref={(node) => {
          elRef.current = node
          if (typeof forwardedRef === 'function') forwardedRef(node)
          else if (forwardedRef) forwardedRef.current = node
        }}
        id={contentId}
        role="tooltip"
        data-slot="tooltip-content"
        data-state={shown ? 'open' : 'closed'}
        aria-hidden={!shown}
        className="pointer-events-none fixed top-0 left-0 z-9999 w-max max-w-[min(20rem,calc(100vw-1rem))] [@media(hover:none)]:hidden"
        // Hidden until the first measurement so it never flashes at the top-left corner.
        style={{ ...style, visibility: 'hidden' }}
      >
        <div
          {...props}
          className={cn(
            'origin-top-left rounded-lg border border-border bg-popover px-3 py-2.5 text-xs leading-snug font-medium text-balance text-popover-foreground shadow-md',
            'transition-[opacity,scale] duration-150 ease-out motion-reduce:transition-none',
            shown ? 'scale-100 opacity-100' : 'scale-95 opacity-0',
            className,
          )}
        >
          {children}
        </div>
      </div>,
      document.body,
    )
  },
)
TooltipContent.displayName = 'TooltipContent'

/** Shortcut badge shown after the label, e.g. <TooltipContent>New task <TooltipHotkey>N</TooltipHotkey></TooltipContent>. */
function TooltipHotkey({ children }: { children: React.ReactNode }) {
  return (
    <kbd
      className="ml-2 inline-flex h-4 min-w-4 items-center justify-center rounded border border-border bg-secondary px-1 align-middle text-[0.625rem] font-semibold text-muted-foreground"
      style={{ fontFamily: "'JetBrains Mono', monospace" }}
    >
      {children}
    </kbd>
  )
}

/** True unless tooltips were switched off in the settings. Hand-built hover cards use this too. */
function useTooltipsEnabled(): boolean {
  return React.useContext(EnabledContext)
}

export {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipHotkey,
  TooltipProvider,
  useTooltipsEnabled,
}
