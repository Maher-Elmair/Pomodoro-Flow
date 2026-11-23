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
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'

import {
  CENTER,
  CIRCUMFERENCE,
  MAX_PATH_CHARS,
  RADIUS,
  REDIRECT_SECONDS,
  RING_COLOR,
  STATUS_TEXT,
  TICKS,
  alpha,
  container,
  formatTime,
  getRingColor,
  item,
  useNotFoundTimer,
} from './not-found-logic'
import ParticlesBackground from '../ParticlesBackground'

// ═════════════════════════════════════════════════════════════════════════════
// Ring — same arc + head dot + time-based color as FocusMode / PomodoroTimer
// ═════════════════════════════════════════════════════════════════════════════

/**
 * While the timer runs, progress is recomputed on every animation frame from the wall-clock
 * end time, so the arc moves continuously. Only this small component re-renders per frame.
 */
function RingProgress({
  color,
  progress,
  running,
  endsAt,
  totalTime,
}: {
  color: string
  progress: number
  running: boolean
  endsAt: number | null | undefined
  totalTime: number
}) {
  const [live, setLive] = useState<number | null>(null)

  useEffect(() => {
    if (!running || !endsAt) return
    let frame = 0
    const tick = () => {
      const remaining = Math.max(0, (endsAt - Date.now()) / 1000)
      setLive(Math.min(1, remaining / Math.max(1, totalTime)))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [running, endsAt, totalTime])

  const p = running && endsAt && live !== null ? live : progress
  const ringColor = getRingColor(color, p)

  return (
    <>
      {/* Progress arc */}
      <circle
        cx={CENTER}
        cy={CENTER}
        r={RADIUS}
        fill="none"
        stroke={ringColor}
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray={CIRCUMFERENCE}
        strokeDashoffset={CIRCUMFERENCE * (1 - p)}
        transform={`rotate(-90 ${CENTER} ${CENTER})`}
        className="motion-reduce:transition-none!"
        style={{ transition: 'stroke 0.3s ease' }}
      />

      {/* Dot at the head of the arc. Hidden when the ring is full or empty. */}
      <g
        style={{
          transform: `rotate(${p * 360}deg)`,
          transformOrigin: `${CENTER}px ${CENTER}px`,
          opacity: p > 0 && p < 1 ? 1 : 0,
        }}
      >
        <circle
          cx={CENTER}
          cy={CENTER - RADIUS}
          r="7"
          stroke="var(--color-background)"
          strokeWidth="2.5"
          style={{ fill: ringColor, transition: 'fill 0.3s ease' }}
        />
      </g>
    </>
  )
}

// ═════════════════════════════════════════════════════════════════════════════
// Tooltip — one shared tooltip that follows the cursor (same approach as TodaySummary)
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
      // Only for keyboard focus — a mouse click already hides the tooltip.
      if (!e.currentTarget.matches(':focus-visible')) return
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
        className={`pointer-events-none fixed left-0 top-0 z-50 flex w-max max-w-[min(16rem,calc(100vw-1.5rem))] items-center gap-2 rounded-lg border border-border bg-popover px-3 py-2 text-popover-foreground shadow-lg transition-opacity duration-150 [@media(hover:none)]:hidden ${
          hovered ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <span
          className={`break-all text-xs font-semibold leading-snug text-foreground ${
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
// Not found view
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Never scrolls — on any screen. Same layout idea as FocusMode:
 *
 *  - The root is exactly the viewport (`fixed inset-0 overflow-hidden`).
 *  - The ring takes whatever space is left after the text / controls, and is sized by
 *    `min(width, height)` of that space (container units), so it shrinks on short screens
 *    instead of pushing content out.
 *  - Short landscape screens (phones on their side) switch to two columns: ring | text + controls.
 *  - On short screens the secondary text drops out (status line → description → heading),
 *    it stays available to screen readers (`sr-only`).
 *  - Controls and the text inside the ring adapt to *their own* width (container queries).
 */
export function NotFoundView() {
  const pathname = usePathname()
  const reduceMotion = useReducedMotion()
  const { bind, portal } = useCursorTip()

  const { status, seconds, endsAt, progress, isFinished, togglePause } = useNotFoundTimer()

  const isRunning = status === 'counting'
  const isPaused = status === 'paused'
  const isExpired = status === 'expired'
  const modeColor = RING_COLOR

  const { m: minutes, s: secs } = formatTime(seconds)
  const { m: elapsedMin, s: elapsedS } = formatTime(REDIRECT_SECONDS - seconds)
  const percent = Math.round((1 - seconds / REDIRECT_SECONDS) * 100)

  const badgeStatus = isPaused ? 'Paused' : isExpired ? 'Time’s up' : 'Redirecting'

  // Path display
  const showPath = !!pathname && pathname !== '/'
  const isLongPath = !!pathname && pathname.length > MAX_PATH_CHARS
  const shortPath = isLongPath ? `${pathname.slice(0, MAX_PATH_CHARS)}…` : pathname

  // Lock page scroll on <html> AND <body> (same as FocusMode), restore on unmount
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

  return (
    <div className="fixed inset-0 isolate overflow-hidden overscroll-none bg-background text-foreground">
      <ParticlesBackground />

      {/* Soft ambient glow */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: `radial-gradient(55% 45% at 50% 38%, ${alpha(modeColor, 15)} 0%, transparent 70%)`,
        }}
      />

      <motion.div
        className="relative z-10 flex h-full min-h-0 w-full flex-col"
        variants={container}
        initial={reduceMotion ? false : 'hidden'}
        animate="show"
      >
        {/* Top bar */}
        <motion.header
          variants={item}
          className="flex shrink-0 items-center justify-center gap-3 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-7 sm:pt-5 [@media(orientation:landscape)_and_(max-height:480px)]:pt-2"
        >
          <div className="flex max-w-full items-center gap-2 rounded-full border border-border bg-card/60 px-3 py-1.5 text-[0.65rem] font-semibold uppercase tracking-[0.16em] backdrop-blur-md sm:gap-2.5 sm:px-3.5 sm:text-[0.7rem]">
            <span className="relative flex size-1.5 shrink-0">
              {!reduceMotion && isRunning && (
                <span
                  className="absolute inline-flex size-full animate-ping rounded-full opacity-75"
                  style={{ backgroundColor: modeColor }}
                />
              )}
              <span
                className="relative inline-flex size-1.5 rounded-full"
                style={{ backgroundColor: modeColor, boxShadow: `0 0 10px ${modeColor}` }}
              />
            </span>
            <span className="truncate text-foreground">404</span>
            <span className="hidden truncate text-muted-foreground sm:inline">
              · Session not found
            </span>
            <span className="truncate text-foreground/70">· {badgeStatus}</span>
          </div>
        </motion.header>

        {/*
          Main area. Portrait: ring / text / controls in one column (ring flexes).
          Short landscape: ring on the left, text + controls on the right.
          The right-hand group is `display: contents` in portrait so `order-*` can interleave
          its children with the ring.
        */}
        <main className="flex min-h-0 flex-1 flex-col items-center gap-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-2 sm:gap-5 sm:px-7 sm:pt-3 [@media(orientation:landscape)_and_(max-height:480px)]:flex-row [@media(orientation:landscape)_and_(max-height:480px)]:gap-6 [@media(orientation:landscape)_and_(max-height:480px)]:pt-1">
          {/* Ring area: takes all the leftover space; the ring fits inside it (min of w/h). */}
          <motion.div
            variants={item}
            className="order-1 flex min-h-0 min-w-0 flex-1 items-center justify-center self-stretch [@media(orientation:landscape)_and_(max-height:480px)]:order-0"
            style={{ containerType: 'size' }}
          >
            <div
              className="@container relative aspect-square select-none"
              style={{ width: 'min(100cqw, 100cqh, 320px)' }}
            >
              <svg viewBox="0 0 256 256" className="size-full" aria-hidden="true">
                {/* tick marks (minor ticks hidden when the ring is small) */}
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
                <RingProgress
                  color={modeColor}
                  progress={progress}
                  running={isRunning}
                  endsAt={endsAt}
                  totalTime={REDIRECT_SECONDS}
                />
              </svg>

              {/* Inner glow — subtle, static */}
              <div
                aria-hidden
                className="pointer-events-none absolute inset-[13%] rounded-full opacity-20 blur-3xl"
                style={{ background: modeColor }}
              />

              {/* Completion pulse */}
              {isFinished && !reduceMotion && (
                <motion.span
                  aria-hidden
                  className="pointer-events-none absolute inset-[3%] rounded-full border-2"
                  style={{ borderColor: modeColor }}
                  initial={{ opacity: 0.7, scale: 0.9 }}
                  animate={{ opacity: 0, scale: 1.12 }}
                  transition={{ duration: 0.7, ease: 'easeOut' }}
                />
              )}

              {/* Time display — everything scales with the ring (cqw) and drops out as it shrinks */}
              <div
                role="timer"
                aria-label={`Redirect countdown, ${Number(minutes)} minutes ${Number(secs)} seconds remaining`}
                className="absolute inset-0 flex min-w-0 flex-col items-center justify-center gap-[1.8cqw] px-[14%]"
              >
                <span
                  aria-hidden="true"
                  className="hidden text-[clamp(0.5rem,3cqw,0.8rem)] tabular-nums leading-none tracking-[0.24em] text-muted-foreground @[12rem]:block"
                  style={{ fontFamily: "'JetBrains Mono', monospace" }}
                >
                  {percent}%
                </span>

                <span
                  aria-hidden="true"
                  className="max-w-full text-[clamp(1.25rem,22cqw,6rem)] font-extralight leading-none tabular-nums text-foreground"
                  style={{
                    fontFamily: "'JetBrains Mono', monospace",
                    letterSpacing: '-0.05em',
                  }}
                >
                  {minutes}
                  <span className={isRunning ? 'motion-safe:animate-pulse' : undefined}>:</span>
                  {secs}
                </span>

                <span className="hidden max-w-full truncate text-[clamp(0.5rem,3.2cqw,0.7rem)] uppercase leading-tight tracking-[0.18em] text-muted-foreground @[9rem]:block">
                  Not found
                  <span className="hidden @[16rem]:inline">
                    {' '}
                    · {elapsedMin}:{elapsedS} elapsed
                  </span>
                </span>

                {showPath && (
                  <div
                    {...bind({ label: pathname, mono: true })}
                    className="hidden min-w-0 max-w-[60cqw] cursor-default items-center @[11rem]:flex gap-[clamp(0.3rem,1.8cqw,0.5rem)] rounded-full border px-[clamp(0.5rem,3.5cqw,0.75rem)] py-[clamp(0.15rem,1cqw,0.25rem)]"
                    style={{
                      backgroundColor: alpha(modeColor, 12),
                      borderColor: alpha(modeColor, 28),
                    }}
                  >
                    <div
                      className="size-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: modeColor }}
                    />
                    <span className="min-w-0 truncate font-mono text-[clamp(0.55rem,3.6cqw,0.75rem)] font-medium leading-snug text-foreground">
                      {shortPath}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </motion.div>

          {/* Right-hand group (landscape) / plain siblings of the ring (portrait) */}
          <div className="contents [@media(orientation:landscape)_and_(max-height:480px)]:flex [@media(orientation:landscape)_and_(max-height:480px)]:w-[min(22rem,46%)] [@media(orientation:landscape)_and_(max-height:480px)]:shrink-0 [@media(orientation:landscape)_and_(max-height:480px)]:flex-col [@media(orientation:landscape)_and_(max-height:480px)]:items-center [@media(orientation:landscape)_and_(max-height:480px)]:justify-center [@media(orientation:landscape)_and_(max-height:480px)]:gap-4">
            {/* Text. Drops out on short screens: status line → description → heading (still read by screen readers). */}
            <motion.div
              variants={item}
              className="order-2 w-full max-w-md text-balance text-center [@media(orientation:landscape)_and_(max-height:480px)]:order-0"
            >
              <h1 className="text-lg font-semibold text-foreground sm:text-xl [@media(max-height:359px)_and_(orientation:portrait)]:sr-only [@media(orientation:landscape)_and_(max-height:229px)]:sr-only">
                This page took a break
              </h1>

              <div className="mt-1 text-xs text-muted-foreground sm:text-sm [@media(max-height:439px)_and_(orientation:portrait)]:sr-only [@media(orientation:landscape)_and_(max-height:289px)]:sr-only">
                {showPath ? (
                  <p>
                    The page{' '}
                    <code className="break-all rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-foreground">
                      <span aria-hidden={isLongPath}>{shortPath}</span>

                      {isLongPath && <span className="sr-only">{pathname}</span>}
                    </code>{' '}
                    doesn&apos;t exist or has been moved.
                  </p>
                ) : (
                  <p>The page you&apos;re looking for doesn&apos;t exist or has been moved.</p>
                )}
              </div>

              {/* Dynamic status message */}
              <div
                aria-live="polite"
                className="mt-1 text-xs text-muted-foreground/80 sm:text-sm [@media(max-height:519px)_and_(orientation:portrait)]:sr-only [@media(min-height:481px)_and_(max-height:519px)]:sr-only [@media(orientation:landscape)_and_(max-height:359px)]:sr-only"
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.p
                    key={status}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.2 }}
                  >
                    {STATUS_TEXT[status]}
                  </motion.p>
                </AnimatePresence>
              </div>
            </motion.div>

            {/* Controls — sized by their own width, so they can't leave the screen */}
            <motion.div
              variants={item}
              className="@container order-3 w-full [@media(orientation:landscape)_and_(max-height:480px)]:order-0"
            >
              <div className="flex items-center justify-center gap-2 @[20rem]:gap-4">
                {/* Left slot: Home (spacer once the main button becomes "Go home") */}
                {isFinished ? (
                  <div
                    aria-hidden
                    className="hidden size-10 shrink-0 @[17rem]:block @[28rem]:size-11"
                  />
                ) : (
                  <Link
                    {...bind({ label: 'Go home', hotkey: 'H' })}
                    href="/"
                    aria-label="Go home"
                    className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-card/50 text-muted-foreground backdrop-blur-md transition-all hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[28rem]:size-11"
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
                  </Link>
                )}

                {/* Main button: Stay here / Resume → Go home once finished */}
                <motion.div
                  whileTap={{ scale: 0.95 }}
                  whileHover={{ scale: 1.03 }}
                  className="shrink-0"
                >
                  {(() => {
                    const mainClass =
                      'relative flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full p-0 text-sm font-semibold tracking-[0.02em] text-white transition-[filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background @[20rem]:h-12 @[20rem]:w-auto @[20rem]:min-w-36 @[20rem]:px-8 @[28rem]:h-14 @[28rem]:min-w-40 @[28rem]:px-10 @[28rem]:text-[0.9rem]'
                    const mainStyle = {
                      backgroundColor: modeColor,
                      boxShadow: `0 10px 30px -12px ${modeColor}, inset 0 1px 0 rgba(255,255,255,0.18)`,
                    }

                    if (isFinished) {
                      return (
                        <Link
                          {...bind({ label: 'Go home', hotkey: 'H' })}
                          href="/"
                          aria-label="Go home"
                          className={mainClass}
                          style={mainStyle}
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
                            <path d="M3 10.5 12 3l9 7.5" />
                            <path d="M5 9.5V21h14V9.5" />
                          </svg>
                          <span className="hidden @[20rem]:inline">Go home</span>
                        </Link>
                      )
                    }

                    return (
                      <button
                        {...bind({
                          label: isRunning ? 'Stay here — pause redirect' : 'Resume redirect',
                          hotkey: 'Space',
                        })}
                        type="button"
                        onClick={togglePause}
                        aria-label={
                          isRunning
                            ? 'Stay here — pause the redirect timer'
                            : 'Resume timer — continue the redirect'
                        }
                        className={mainClass}
                        style={mainStyle}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          className="size-5 @[20rem]:mr-2"
                          fill="currentColor"
                          aria-hidden
                        >
                          {isRunning ? (
                            <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" />
                          ) : (
                            <path d="M8 5.5v13l10.5-6.5z" />
                          )}
                        </svg>
                        <span className="hidden @[20rem]:inline">
                          {isRunning ? 'Stay here' : 'Resume'}
                        </span>
                      </button>
                    )
                  })()}
                </motion.div>

                {/* Right slot: Back once expired, otherwise a spacer that keeps the main button centered */}
                {isExpired ? (
                  <button
                    {...bind({ label: 'Go back', hotkey: 'B' })}
                    type="button"
                    onClick={() => window.history.back()}
                    aria-label="Go back"
                    className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-card/50 text-muted-foreground backdrop-blur-md transition-all hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[28rem]:size-11"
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
                      <path d="M19 12H5M11 6l-6 6 6 6" />
                    </svg>
                  </button>
                ) : (
                  <div
                    aria-hidden
                    className="hidden size-10 shrink-0 @[17rem]:block @[28rem]:size-11"
                  />
                )}
              </div>
            </motion.div>
          </div>
        </main>

        {/* Keyboard hints — only where there is a keyboard AND spare height */}
        <motion.footer
          variants={item}
          className="hidden shrink-0 items-center justify-center gap-5 pb-4 text-[0.65rem] text-muted-foreground/70 [@media(min-width:768px)_and_(min-height:640px)]:flex"
        >
          {!isFinished && (
            <span className="flex items-center gap-1.5">
              <kbd className="rounded border border-border/60 bg-card/40 px-1.5 py-0.5 font-mono text-[0.6rem] backdrop-blur-sm">
                Space
              </kbd>
              <span>{isPaused ? 'Resume' : 'Pause'}</span>
            </span>
          )}

          <span className="flex items-center gap-1.5">
            <kbd className="rounded border border-border/60 bg-card/40 px-1.5 py-0.5 font-mono text-[0.6rem] backdrop-blur-sm">
              H
            </kbd>
            <span>Home</span>
          </span>

          {isExpired && (
            <span className="flex items-center gap-1.5">
              <kbd className="rounded border border-border/60 bg-card/40 px-1.5 py-0.5 font-mono text-[0.6rem] backdrop-blur-sm">
                B
              </kbd>
              <span>Back</span>
            </span>
          )}

          <span>PomodoroFlow</span>
        </motion.footer>
      </motion.div>

      {portal}
    </div>
  )
}
