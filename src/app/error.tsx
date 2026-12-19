'use client'

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type {
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { createClientErrorId, reportError } from '@/lib/error-reporting'

// ═════════════════════════════════════════════════════════════════════════════
// Constants — same ring geometry as the timer / not-found page
// ═════════════════════════════════════════════════════════════════════════════

const RADIUS = 108
const CIRCUMFERENCE = 2 * Math.PI * RADIUS
const CENTER = 128 // the SVG viewBox is 256 x 256

// Part of the ring that is "still there" — the rest is the gap of the broken ring.
const ARC_SHARE = 0.78

const ERROR_COLOR = 'var(--color-destructive, oklch(0.65 0.22 25))'

// Transparent version of ANY css color (hex, rgb, hsl, oklch, var(...)).
const alpha = (color: string, percent: number) =>
  `color-mix(in oklab, ${color} ${percent}%, transparent)`

// Rounded so the server and the browser print identical numbers (no hydration mismatch).
const round = (n: number) => Math.round(n * 1000) / 1000

const TICKS = Array.from({ length: 60 }, (_, i) => {
  const angle = (i / 60) * Math.PI * 2 - Math.PI / 2
  const major = i % 5 === 0
  const r1 = RADIUS + 9
  const r2 = RADIUS + (major ? 17 : 13)
  return {
    i,
    major,
    x1: round(CENTER + Math.cos(angle) * r1),
    y1: round(CENTER + Math.sin(angle) * r1),
    x2: round(CENTER + Math.cos(angle) * r2),
    y2: round(CENTER + Math.sin(angle) * r2),
  }
})

const isTypingTarget = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (t.isContentEditable ||
    t.tagName === 'INPUT' ||
    t.tagName === 'TEXTAREA' ||
    t.tagName === 'SELECT')

// A full navigation on purpose. Client-side navigation to the current route would be a
// no-op for the error boundary, whereas a document load always starts from a clean state.
// eslint-disable-next-line @next/next/no-location-assign-relative-destination
const goHome = () => window.location.assign('/')

const ICON_BUTTON =
  'flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-card/50 text-muted-foreground backdrop-blur-md transition-all hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[28rem]:size-11'

const MAIN_BUTTON =
  'relative flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary p-0 text-sm font-semibold tracking-[0.02em] text-primary-foreground shadow-lg transition-[filter,transform] hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none @[20rem]:h-12 @[20rem]:w-auto @[20rem]:min-w-36 @[20rem]:px-8 @[28rem]:h-14 @[28rem]:min-w-40 @[28rem]:px-10 @[28rem]:text-[0.9rem]'

// ═════════════════════════════════════════════════════════════════════════════
// Tooltip — one shared tooltip that follows the cursor (same as the not-found page)
// ═════════════════════════════════════════════════════════════════════════════

type TipContent = { label: string; hotkey?: string; mono?: boolean }

/**
 * Single shared tooltip (portal + position:fixed, clamped to the viewport). Its position is
 * written straight to the DOM, so mouse moves never re-render the page. It also opens on
 * keyboard focus (next to the focused element) and closes on leave / blur / press / Esc.
 * Spread `bind({ label, hotkey })` on any element that needs a tooltip.
 */
function useCursorTip() {
  // false on the server / first render, true on the client (portal needs document).
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  )
  const [hovered, setHovered] = useState(false)
  const [content, setContent] = useState<TipContent>({ label: '' })
  const lastPos = useRef({ x: 0, y: 0 })
  const tipRef = useRef<HTMLDivElement>(null)
  const keyboardUsed = useRef(false)

  // The tooltip only opens on focus after the user pressed a key, so the automatic focus
  // on the main button when the page appears does not pop a tooltip by itself.
  useEffect(() => {
    const onKey = () => {
      keyboardUsed.current = true
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const place = useCallback(() => {
    const el = tipRef.current
    if (!el) return
    const gap = 10
    const pad = 12
    const { x: cx, y: cy } = lastPos.current
    let x = cx + gap
    let y = cy + gap
    if (x + el.offsetWidth + pad > window.innerWidth) x = cx - el.offsetWidth - gap
    if (y + el.offsetHeight + pad > window.innerHeight) y = cy - el.offsetHeight - gap
    el.style.transform = `translate(${Math.max(pad, x)}px, ${Math.max(pad, y)}px)`
  }, [])

  useLayoutEffect(place, [place, hovered, content, mounted])

  const bind = (c: TipContent) => ({
    onMouseEnter: (e: ReactMouseEvent) => {
      lastPos.current = { x: e.clientX, y: e.clientY }
      setContent(c)
      setHovered(true)
    },
    onMouseMove: (e: ReactMouseEvent) => {
      lastPos.current = { x: e.clientX, y: e.clientY }
      place()
    },
    onMouseLeave: () => setHovered(false),
    onMouseDown: () => setHovered(false),
    onFocus: (e: ReactFocusEvent<HTMLElement>) => {
      if (!keyboardUsed.current || !e.currentTarget.matches(':focus-visible')) return
      const r = e.currentTarget.getBoundingClientRect()
      lastPos.current = { x: r.left + r.width / 2, y: r.bottom }
      setContent(c)
      setHovered(true)
    },
    onBlur: () => setHovered(false),
    onKeyDown: (e: ReactKeyboardEvent) => {
      if (e.key === 'Escape') setHovered(false)
    },
  })

  const portal =
    mounted &&
    createPortal(
      <div
        ref={tipRef}
        role="tooltip"
        aria-hidden={!hovered}
        className={`pointer-events-none fixed left-0 top-0 z-50 flex w-max max-w-[min(18rem,calc(100vw-1.5rem))] items-center gap-2 rounded-lg border border-border bg-popover px-3 py-2 text-popover-foreground shadow-lg transition-opacity duration-150 [@media(hover:none)]:hidden ${
          hovered ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <span
          className={`text-xs font-semibold leading-snug text-foreground wrap-break-word ${
            content.mono ? 'font-mono' : ''
          }`}
        >
          {content.label}
        </span>

        {content.hotkey && (
          <kbd className="shrink-0 rounded border border-border/70 bg-muted px-1.5 py-0.5 font-mono text-[0.625rem] font-semibold leading-none text-muted-foreground">
            {content.hotkey}
          </kbd>
        )}
      </div>,
      document.body,
    )

  return { bind, portal }
}

// ═════════════════════════════════════════════════════════════════════════════
// Error page
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Shown when a page throws. Layout rules are the same as the not-found page:
 *
 *  - Never scrolls (`fixed inset-0 overflow-hidden`), on any screen size or orientation.
 *  - The ring takes the leftover space and shrinks on short screens.
 *  - Short landscape screens switch to two columns.
 *  - On short screens the secondary text drops out (error ID → description → heading).
 *
 * It deliberately uses no animation library, no particles and no shared components:
 * an error screen must not depend on code that could be the thing that failed.
 */
export default function ErrorPage({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  const { bind, portal } = useCursorTip()
  const retryRef = useRef<HTMLButtonElement>(null)
  // const [copied, setCopied] = useState(false)

  // Server errors carry a digest that matches the server log. Client-only failures get a
  // generated identifier instead, so the user always has something to quote to support.
  const [clientErrorId] = useState(createClientErrorId)
  const errorId = error.digest ?? clientErrorId

  const isDev = process.env.NODE_ENV === 'development'

  // Report once per error (reportError ignores the same error object reported twice).
  useEffect(() => {
    reportError(
      error,
      { boundary: 'next_error_boundary', digest: error.digest, errorId },
      { mechanism: 'react_error_boundary', handled: true, severity: 'error' },
    )
  }, [error, errorId])

  // Keyboard users land on the main action.
  useEffect(() => {
    retryRef.current?.focus({ preventScroll: true })
  }, [])

  // Lock page scroll on <html> AND <body>, restore on unmount.
  useEffect(() => {
    const html = document.documentElement
    const prevHtmlOverflow = html.style.overflow
    const prevGutter = html.style.getPropertyValue('scrollbar-gutter')
    const prevBodyOverflow = document.body.style.overflow
    html.style.overflow = 'hidden'
    html.style.setProperty('scrollbar-gutter', 'auto')
    document.body.style.overflow = 'hidden'

    return () => {
      html.style.overflow = prevHtmlOverflow
      if (prevGutter) html.style.setProperty('scrollbar-gutter', prevGutter)
      else html.style.removeProperty('scrollbar-gutter')
      document.body.style.overflow = prevBodyOverflow
    }
  }, [])

  // Keyboard shortcuts: R = try again, H = home.
  // `code` is layout independent, so the shortcuts also work on non-Latin keyboards
  // (this matches the shortcut handling in App.tsx).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return

      if (e.code === 'KeyR') retry()
      else if (e.code === 'KeyH') goHome()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [retry])

  // "Copied" feedback goes away by itself.
  // useEffect(() => {
  //   if (!copied) return
  //   const id = setTimeout(() => setCopied(false), 2000)
  //   return () => clearTimeout(id)
  // }, [copied])

  // const copyId = async () => {
  //   try {
  //     await navigator.clipboard.writeText(errorId)
  //     setCopied(true)
  //   } catch {
  //     /* clipboard can be blocked — the ID stays selectable on screen */
  //   }
  // }

  return (
    <div className="fixed inset-0 isolate overflow-hidden overscroll-none bg-background text-foreground">
      {/* Soft ambient glow */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: `radial-gradient(55% 45% at 50% 38%, ${alpha(ERROR_COLOR, 12)} 0%, transparent 70%)`,
        }}
      />

      <div className="relative z-10 flex h-full min-h-0 w-full flex-col">
        {/* Top bar */}
        <header className="flex shrink-0 items-center justify-center pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-7 sm:pt-5 [@media(orientation:landscape)_and_(max-height:480px)]:pt-2">
          <div className="flex max-w-full items-center gap-2 rounded-full border border-border bg-card/60 px-3 py-1.5 text-[0.65rem] font-semibold uppercase tracking-[0.16em] backdrop-blur-md sm:gap-2.5 sm:px-3.5 sm:text-[0.7rem]">
            <span
              aria-hidden
              className="size-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: ERROR_COLOR, boxShadow: `0 0 10px ${ERROR_COLOR}` }}
            />
            <span className="truncate text-foreground">Error</span>
            <span className="hidden truncate text-muted-foreground sm:inline">
              · Something went wrong
            </span>
          </div>
        </header>

        {/*
          Portrait: ring / text / actions in one column (ring flexes).
          Short landscape: ring on the left, text + actions on the right.
        */}
        <main className="flex min-h-0 flex-1 flex-col items-center gap-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-2 sm:gap-5 sm:px-7 sm:pt-3 [@media(orientation:landscape)_and_(max-height:480px)]:flex-row [@media(orientation:landscape)_and_(max-height:480px)]:gap-6 [@media(orientation:landscape)_and_(max-height:480px)]:pt-1">
          {/* Ring area: takes all the leftover space; the ring fits inside it (min of w/h). */}
          <div
            aria-hidden
            className="order-1 flex min-h-0 min-w-0 flex-1 items-center justify-center self-stretch [@media(orientation:landscape)_and_(max-height:480px)]:order-0"
            style={{ containerType: 'size' }}
          >
            <div
              className="@container relative aspect-square select-none"
              style={{ width: 'min(100cqw, 100cqh, 320px)' }}
            >
              <svg viewBox="0 0 256 256" className="size-full">
                {TICKS.map((t) => (
                  <line
                    key={t.i}
                    x1={t.x1}
                    y1={t.y1}
                    x2={t.x2}
                    y2={t.y2}
                    stroke="currentColor"
                    className={
                      t.major
                        ? 'text-muted-foreground/50'
                        : 'text-muted-foreground/20 @max-[15rem]:hidden'
                    }
                    strokeWidth={t.major ? 1.6 : 1}
                    strokeLinecap="round"
                  />
                ))}

                {/* Track */}
                <circle
                  cx={CENTER}
                  cy={CENTER}
                  r={RADIUS}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="5"
                  className="text-secondary"
                />

                {/* Broken ring */}
                <circle
                  cx={CENTER}
                  cy={CENTER}
                  r={RADIUS}
                  fill="none"
                  stroke={ERROR_COLOR}
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeDasharray={`${CIRCUMFERENCE * ARC_SHARE} ${CIRCUMFERENCE}`}
                  transform={`rotate(-90 ${CENTER} ${CENTER})`}
                />

                {/* Dot at the end of the arc, like the timer's head dot */}
                <g
                  style={{
                    transform: `rotate(${ARC_SHARE * 360}deg)`,
                    transformOrigin: `${CENTER}px ${CENTER}px`,
                  }}
                >
                  <circle
                    cx={CENTER}
                    cy={CENTER - RADIUS}
                    r="7"
                    stroke="var(--color-background)"
                    strokeWidth="2.5"
                    style={{ fill: ERROR_COLOR }}
                  />
                </g>
              </svg>

              {/* Inner glow — subtle, static */}
              <div
                className="pointer-events-none absolute inset-[13%] rounded-full opacity-20 blur-3xl"
                style={{ background: ERROR_COLOR }}
              />

              {/* Center — scales with the ring (cqw) and drops out as it shrinks */}
              <div className="absolute inset-0 flex min-w-0 flex-col items-center justify-center gap-[1.8cqw] px-[14%]">
                <span
                  className="max-w-full text-[clamp(1.5rem,34cqw,8rem)] font-extralight leading-none"
                  style={{ fontFamily: "'JetBrains Mono', monospace", color: ERROR_COLOR }}
                >
                  !
                </span>
                <span className="hidden max-w-full truncate text-[clamp(0.5rem,3.2cqw,0.7rem)] uppercase leading-tight tracking-[0.18em] text-muted-foreground @[9rem]:block">
                  Didn&apos;t load
                </span>
              </div>
            </div>
          </div>

          {/* Right-hand group (landscape) / plain siblings of the ring (portrait) */}
          <div className="contents [@media(orientation:landscape)_and_(max-height:480px)]:flex [@media(orientation:landscape)_and_(max-height:480px)]:w-[min(22rem,46%)] [@media(orientation:landscape)_and_(max-height:480px)]:shrink-0 [@media(orientation:landscape)_and_(max-height:480px)]:flex-col [@media(orientation:landscape)_and_(max-height:480px)]:items-center [@media(orientation:landscape)_and_(max-height:480px)]:justify-center [@media(orientation:landscape)_and_(max-height:480px)]:gap-4">
            {/* Text. Drops out on short screens: error ID → description → heading. */}
            <div
              role="alert"
              className="order-2 w-full max-w-md text-balance text-center [@media(orientation:landscape)_and_(max-height:480px)]:order-0"
            >
              <h1 className="text-lg font-semibold tracking-tight text-foreground sm:text-xl [@media(max-height:359px)_and_(orientation:portrait)]:sr-only [@media(orientation:landscape)_and_(max-height:229px)]:sr-only">
                This page didn&apos;t load
              </h1>

              <p className="mt-1 text-xs text-muted-foreground sm:text-sm [@media(max-height:439px)_and_(orientation:portrait)]:sr-only [@media(orientation:landscape)_and_(max-height:289px)]:sr-only">
                Something went wrong on our end. You can try again, reload the page or head back
                home.
              </p>

              {/* Development only: the real error. Fits its content, never shown in production. */}
              {isDev && error.message && (
                <div
                  {...bind({ label: `${error.name}: ${error.message}`, mono: true })}
                  className="mx-auto mt-3 flex w-fit max-w-full cursor-default items-start gap-2 rounded-lg border px-3 py-2 text-left [@media(max-height:639px)]:hidden"
                  style={{
                    backgroundColor: alpha(ERROR_COLOR, 10),
                    borderColor: alpha(ERROR_COLOR, 30),
                  }}
                >
                  <span
                    className="mt-px shrink-0 rounded px-1.5 py-0.5 text-[0.6rem] font-bold uppercase leading-none tracking-wider"
                    style={{ backgroundColor: alpha(ERROR_COLOR, 18), color: ERROR_COLOR }}
                  >
                    Dev
                  </span>
                  <p className="line-clamp-3 min-w-0 text-xs leading-snug wrap-break-word text-foreground">
                    <span className="font-mono font-semibold" style={{ color: ERROR_COLOR }}>
                      {error.name}
                    </span>
                    <span className="text-muted-foreground">: </span>
                    <span className="font-mono">{error.message}</span>
                  </p>
                </div>
              )}

              {/* Error ID — lets support match this screen to the server log */}
              {/* <button
                {...bind({ label: copied ? 'Copied to clipboard' : 'Copy error ID' })}
                type="button"
                onClick={copyId}
                aria-label={copied ? 'Error ID copied' : `Copy error ID ${errorId}`}
                className="mx-auto mt-3 inline-flex max-w-full cursor-pointer items-center gap-2 rounded-full border border-border bg-card/60 px-3 py-1 text-[0.7rem] text-muted-foreground backdrop-blur-md transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(max-height:519px)_and_(orientation:portrait)]:hidden [@media(min-height:481px)_and_(max-height:519px)]:hidden [@media(orientation:landscape)_and_(max-height:359px)]:hidden"
              >
                <span className="shrink-0">{copied ? 'Copied' : 'Error ID'}</span>
                <code className="min-w-0 select-all truncate font-mono text-foreground">
                  {errorId}
                </code>
                <svg
                  viewBox="0 0 24 24"
                  className="size-3.5 shrink-0"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  {copied ? (
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  ) : (
                    <>
                      <rect x="9" y="9" width="11" height="11" rx="2" />
                      <path d="M5 15V6a2 2 0 0 1 2-2h9" />
                    </>
                  )}
                </svg>
              </button> */}
            </div>

            {/* Actions — sized by their own width, so they can't leave the screen */}
            <div className="@container order-3 w-full [@media(orientation:landscape)_and_(max-height:480px)]:order-0">
              <div className="flex items-center justify-center gap-2 @[20rem]:gap-4">
                {/* Home */}
                <button
                  {...bind({ label: 'Go home', hotkey: 'H' })}
                  type="button"
                  onClick={goHome}
                  aria-label="Go home"
                  className={ICON_BUTTON}
                >
                  <svg
                    viewBox="0 0 24 24"
                    className="size-4 @[28rem]:size-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    <path d="M3 10.5 12 3l9 7.5" />
                    <path d="M5 9.5V21h14V9.5" />
                  </svg>
                </button>

                {/* Try again */}
                <button
                  {...bind({ label: 'Try again', hotkey: 'R' })}
                  ref={retryRef}
                  type="button"
                  onClick={() => retry()}
                  aria-label="Try again"
                  className={MAIN_BUTTON}
                >
                  <svg
                    viewBox="0 0 24 24"
                    className="size-5 @[20rem]:mr-2"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    <path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" />
                    <path d="M21 3v5h-5" />
                    <path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" />
                    <path d="M3 21v-5h5" />
                  </svg>
                  <span className="hidden @[20rem]:inline">Try again</span>
                </button>

                {/* Hard reload — the fallback when "Try again" keeps failing */}
                <button
                  {...bind({ label: 'Reload page' })}
                  type="button"
                  onClick={() => window.location.reload()}
                  aria-label="Reload page"
                  className={ICON_BUTTON}
                >
                  <svg
                    viewBox="0 0 24 24"
                    className="size-4 @[28rem]:size-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    <path d="M21 12a9 9 0 1 1-3-6.7" />
                    <path d="M21 3v6h-6" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </main>

        {/* Keyboard hints — only where there is a keyboard AND spare height */}
        <footer className="hidden shrink-0 items-center justify-center gap-5 pb-4 text-[0.65rem] text-muted-foreground/70 [@media(min-width:768px)_and_(min-height:640px)]:flex">
          <span className="flex items-center gap-1.5">
            <kbd className="rounded border border-border/60 bg-card/40 px-1.5 py-0.5 font-mono text-[0.6rem] backdrop-blur-sm">
              R
            </kbd>
            <span>Try again</span>
          </span>
          <span className="flex items-center gap-1.5">
            <kbd className="rounded border border-border/60 bg-card/40 px-1.5 py-0.5 font-mono text-[0.6rem] backdrop-blur-sm">
              H
            </kbd>
            <span>Home</span>
          </span>
        </footer>
      </div>

      {portal}
    </div>
  )
}
