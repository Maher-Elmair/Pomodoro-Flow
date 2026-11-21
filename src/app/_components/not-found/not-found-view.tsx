
'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useTransform,
} from 'motion/react'

import {
  MAX_PATH_CHARS,
  PARTICLES,
  REDIRECT_SECONDS,
  STATUS_TEXT,
  TICKS,
  container,
  item,
  useNotFoundTimer,
} from './not-found-logic'

export function NotFoundView() {
  const pathname = usePathname()
  const reduceMotion = useReducedMotion()

  const {
    status,
    elapsed,
    isFinished,
    timeLabel,
    togglePause,
  } = useNotFoundTimer()

  const [litTicks, setLitTicks] = useState(0)

  // ============================================
  // Path Display
  // ============================================

  const isLongPath = !!pathname && pathname.length > MAX_PATH_CHARS

  const shortPath = isLongPath
    ? `${pathname.slice(0, MAX_PATH_CHARS)}…`
    : pathname

  // ============================================
  // Countdown Visuals
  // ============================================

  // Remaining ring length
  const remainingLength = useTransform(
    elapsed,
    (value) => 1 - value / REDIRECT_SECONDS,
  )

  // Clock hand rotation
  const handAngle = useTransform(
    elapsed,
    [0, REDIRECT_SECONDS],
    [0, 360],
  )

  // Update illuminated clock ticks
  useMotionValueEvent(elapsed, 'change', (value) => {
    setLitTicks(
      Math.floor((value / REDIRECT_SECONDS) * 60),
    )
  })

  // ============================================
  // Animated 404 Counter
  // ============================================

  const count = useMotionValue(0)

  const countLabel = useTransform(
    count,
    (value) => Math.round(value).toString().padStart(3, '0'),
  )

  useEffect(() => {
    const controls = animate(count, 404, {
      duration: reduceMotion ? 0 : 1,
      delay: reduceMotion ? 0 : 0.1,
      ease: 'easeOut',
    })

    return () => controls.stop()
  }, [count, reduceMotion])

  // ============================================
  // Render
  // ============================================

  return (
    <div className="relative flex min-h-dvh items-center justify-center px-4 py-10 sm:px-6">
      {/* Background layers */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 overflow-hidden bg-background"
      >
        {/* Dotted grid */}
        <div
          className="absolute inset-0 text-muted-foreground/20 [mask-image:radial-gradient(circle_at_center,black,transparent_70%)]"
          style={{
            backgroundImage:
              'radial-gradient(circle, currentColor 1px, transparent 1px)',
            backgroundSize: '28px 28px',
          }}
        />

        {/* Ambient glow */}
        <div className="absolute inset-0 flex items-center justify-center">
          <motion.div
            className="size-[320px] rounded-full bg-primary/10 blur-3xl sm:size-[520px]"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={
              reduceMotion
                ? { opacity: 0.6, scale: 1 }
                : {
                    opacity: [0.4, 0.8, 0.4],
                    scale: [0.95, 1.05, 0.95],
                  }
            }
            transition={
              reduceMotion
                ? { duration: 0 }
                : {
                    duration: 6,
                    repeat: Infinity,
                    ease: 'easeInOut',
                  }
            }
          />
        </div>

        {/* Floating particles */}
        {!reduceMotion &&
          PARTICLES.map((particle) => (
            <motion.span
              key={particle.id}
              className="absolute rounded-full bg-primary/30"
              style={{
                left: `${particle.x}%`,
                top: `${particle.y}%`,
                width: particle.size,
                height: particle.size,
              }}
              animate={{
                y: [0, -particle.drift, 0],
                x: [0, particle.drift / 2, 0],
                opacity: [0.15, 0.6, 0.15],
              }}
              transition={{
                duration: particle.duration,
                delay: particle.delay,
                repeat: Infinity,
                ease: 'easeInOut',
              }}
            />
          ))}
      </div>

      {/* Main content */}
      <motion.div
        className="relative z-10 flex w-full max-w-md flex-col items-center text-center"
        variants={container}
        initial="hidden"
        animate="show"
      >
        {/* Status badge */}
        <motion.div
          variants={item}
          className="mb-6 inline-flex items-center gap-2 rounded-full border border-border bg-card/60 px-3 py-1 text-xs font-medium text-muted-foreground backdrop-blur sm:mb-8"
        >
          <span className="relative flex size-2">
            {!reduceMotion && status === 'counting' && (
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-75" />
            )}

            <span className="relative inline-flex size-2 rounded-full bg-primary" />
          </span>

          Session not found
        </motion.div>

        {/* Countdown clock */}
        <motion.div
          variants={item}
          className="relative flex size-56 items-center justify-center text-primary sm:size-64 lg:size-72"
        >
          <svg
            viewBox="0 0 220 220"
            className="absolute inset-0 size-full"
            aria-hidden
          >
            <defs>
              {/* Ring gradient */}
              <linearGradient
                id="ring-gradient"
                x1="0"
                y1="0"
                x2="1"
                y2="1"
              >
                <stop
                  offset="0%"
                  style={{ stopColor: 'currentColor' }}
                />

                <stop
                  offset="100%"
                  style={{
                    stopColor: 'color-mix(in oklab, currentColor 60%, white)',
                  }}
                />
              </linearGradient>
            </defs>

            {/* Clock ticks */}
            {TICKS.map((tick) => (
              <line
                key={tick}
                x1="110"
                y1="6"
                x2="110"
                y2={tick % 5 === 0 ? 18 : 12}
                transform={`rotate(${tick * 6} 110 110)`}
                strokeWidth={tick % 5 === 0 ? 2.5 : 1.5}
                strokeLinecap="round"
                className={`transition-colors duration-300 ${
                  tick <= litTicks
                    ? 'stroke-primary'
                    : tick % 5 === 0
                      ? 'stroke-muted-foreground/60'
                      : 'stroke-muted-foreground/25'
                }`}
                style={
                  tick <= litTicks
                    ? { filter: 'drop-shadow(0 0 3px currentColor)' }
                    : undefined
                }
              />
            ))}

            {/* Background ring */}
            <circle
              cx="110"
              cy="110"
              r="84"
              fill="none"
              strokeWidth="7"
              className="stroke-muted-foreground/15"
            />

            {/* Remaining-time ring */}
            <g transform="translate(220 0) scale(-1 1) rotate(-90 110 110)">
              <motion.circle
                cx="110"
                cy="110"
                r="84"
                fill="none"
                strokeWidth="7"
                strokeLinecap="round"
                stroke="url(#ring-gradient)"
                style={{
                  pathLength: remainingLength,
                  filter: 'drop-shadow(0 0 8px currentColor)',
                }}
              />
            </g>
          </svg>

          {/* Clock hand */}
          <motion.div
            aria-hidden
            className="absolute inset-0"
            style={{ rotate: handAngle }}
          >
            <span
              className="absolute left-1/2 top-[11.8%] size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary sm:size-3"
              style={{ boxShadow: '0 0 14px currentColor' }}
            />
          </motion.div>

          {/* Completion animation */}
          {isFinished && !reduceMotion && (
            <motion.span
              aria-hidden
              className="absolute inset-2 rounded-full border-2 border-primary"
              initial={{ opacity: 0.7, scale: 0.9 }}
              animate={{ opacity: 0, scale: 1.12 }}
              transition={{
                duration: 0.7,
                ease: 'easeOut',
              }}
            />
          )}

          {/* Clock center */}
          <div className="relative flex flex-col items-center">
            <motion.h1
              className="text-5xl font-bold tabular-nums tracking-tight text-foreground sm:text-6xl lg:text-7xl"
              initial={{ opacity: 0, scale: 0.7 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{
                type: 'spring',
                stiffness: 160,
                damping: 14,
                delay: 0.1,
              }}
            >
              <motion.span>{countLabel}</motion.span>
            </motion.h1>

            {/* Timer label or completion icon */}
            <span
              aria-hidden
              className="mt-1 flex h-5 items-center justify-center"
            >
              {isFinished ? (
                <svg
                  viewBox="0 0 24 24"
                  className="size-5 text-primary"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <motion.path
                    d="M5 12.5l4.5 4.5L19 7.5"
                    initial={{ pathLength: 0 }}
                    animate={{ pathLength: 1 }}
                    transition={{
                      duration: 0.4,
                      ease: 'easeOut',
                    }}
                  />
                </svg>
              ) : (
                <span
                  className={`font-mono text-xs tabular-nums transition-colors sm:text-sm ${
                    status === 'paused'
                      ? 'text-muted-foreground'
                      : 'text-primary'
                  }`}
                >
                  {timeLabel}
                </span>
              )}
            </span>
          </div>
        </motion.div>

        {/* Page heading */}
        <motion.h2
          variants={item}
          className="mt-6 text-xl font-semibold text-foreground sm:mt-8 sm:text-2xl"
        >
          This page took a break
        </motion.h2>

        {/* Page description and status */}
        <motion.div
          variants={item}
          className="mt-3 min-h-10"
          aria-live="polite"
        >
          <p className="text-sm text-muted-foreground sm:text-base">
            {pathname && pathname !== '/' ? (
              <>
                The page{' '}

                <code
                  title={pathname}
                  className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-foreground"
                >
                  <span aria-hidden={isLongPath}>
                    {shortPath}
                  </span>

                  {isLongPath && (
                    <span className="sr-only">{pathname}</span>
                  )}
                </code>{' '}

                doesn&apos;t exist or has been moved.
              </>
            ) : (
              <>
                The page you&apos;re looking for doesn&apos;t exist or has been moved.
              </>
            )}
          </p>

          {/* Dynamic status message */}
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={status}
              className="mt-1 text-sm text-muted-foreground/80"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
            >
              {STATUS_TEXT[status]}
            </motion.p>
          </AnimatePresence>
        </motion.div>

        {/* Action buttons */}
        <motion.div
          variants={item}
          className="mt-6 flex w-full flex-col items-stretch gap-3 sm:mt-8 sm:w-auto sm:flex-row sm:items-center sm:justify-center"
        >
          {/* Go home */}
          <Link
            href="/"
            className="inline-flex items-center justify-center gap-2 rounded-md bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-all hover:bg-primary/90 hover:shadow-md hover:shadow-primary/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.98]"
          >
            <svg
              viewBox="0 0 24 24"
              className="size-4"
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

            Go home
          </Link>

          {/* Go back */}
          {status === 'expired' && (
            <button
              type="button"
              onClick={() => window.history.back()}
              className="inline-flex items-center justify-center rounded-md border border-border bg-card/60 px-5 py-2.5 text-sm font-medium text-foreground backdrop-blur transition-all hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.98]"
            >
              Go back
            </button>
          )}

          {/* Pause / Resume */}
          <AnimatePresence mode="wait" initial={false}>
            {!isFinished && (
              <motion.button
                key={status}
                type="button"
                onClick={togglePause}
                aria-label={
                  status === 'counting'
                    ? 'Stay here — pause the redirect timer'
                    : 'Resume timer — continue the redirect'
                }
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
                className="inline-flex items-center justify-center gap-2 rounded-md border border-primary/30 px-4 py-2.5 text-sm font-medium text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.98]"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="size-4"
                  fill="currentColor"
                  aria-hidden
                >
                  {status === 'counting' ? (
                    <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" />
                  ) : (
                    <path d="M8 5.5v13l10.5-6.5z" />
                  )}
                </svg>

                {status === 'counting' ? 'Stay here' : 'Resume timer'}
              </motion.button>
            )}
          </AnimatePresence>
        </motion.div>

        {/* Keyboard shortcuts */}
        <motion.div
          variants={item}
          className="mt-6 hidden flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs text-muted-foreground sm:flex"
        >
          {!isFinished && (
            <span className="inline-flex items-center gap-1.5">
              <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                Space
              </kbd>

              {status === 'paused' ? 'Resume' : 'Pause'}
            </span>
          )}

          <span className="inline-flex items-center gap-1.5">
            <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
              H
            </kbd>

            Home
          </span>

          {status === 'expired' && (
            <span className="inline-flex items-center gap-1.5">
              <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                B
              </kbd>

              Back
            </span>
          )}
        </motion.div>

        {/* Footer */}
        <motion.p
          variants={item}
          className="mt-6 text-xs text-muted-foreground/70 sm:mt-8"
        >
          PomodoroFlow · Stay focused, the timer is still ticking.
        </motion.p>
      </motion.div>
    </div>
  )
}
