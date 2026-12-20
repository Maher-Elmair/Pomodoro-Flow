'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { Variants } from 'motion/react'

import { playUiSound } from '../../lib/sounds'

// ============================================
// Configuration
// ============================================

// Countdown configuration
export const REDIRECT_SECONDS = 60
export const TOTAL_MS = REDIRECT_SECONDS * 1000
export const COMPLETE_DELAY_MS = 700

// Path display configuration
export const MAX_PATH_CHARS = 12

// Ring geometry — identical to FocusMode / PomodoroTimer
export const RADIUS = 108
export const CIRCUMFERENCE = 2 * Math.PI * RADIUS
export const CENTER = 128 // the SVG viewBox is 256 x 256

// Round so the server and the browser print identical numbers (Math.cos/sin can differ
// in the last digits, which caused a hydration mismatch on the tick <line>s).
const round = (n: number) => Math.round(n * 1000) / 1000

// Clock ticks — computed once, same as FocusMode
export const TICKS = Array.from({ length: 60 }, (_, i) => {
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

// ============================================
// Types
// ============================================

export type Status = 'counting' | 'paused' | 'redirecting' | 'expired'

// ============================================
// Status Messages
// ============================================

export const STATUS_TEXT: Record<Status, string> = {
  counting: 'Redirecting you home automatically when the timer ends.',
  paused: 'Redirect paused — resume whenever you’re ready.',
  redirecting: 'Session complete. Taking you back to your focus session…',
  expired: 'Time’s up. You’re still on this page — choose where to go next.',
}

// ============================================
// Animation Variants
// ============================================

export const container: Variants = {
  hidden: {},
  show: {
    transition: {
      staggerChildren: 0.05,
      delayChildren: 0.05,
    },
  },
}

export const item: Variants = {
  hidden: {
    opacity: 0,
    y: 10,
  },
  show: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.3,
      ease: 'easeOut',
    },
  },
}

// ============================================
// Utility Functions
// ============================================

// Keep a number within the specified range
export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

// Convert seconds to { m, s } — same shape as FocusMode
export function formatTime(totalSeconds: number) {
  return {
    m: Math.floor(totalSeconds / 60)
      .toString()
      .padStart(2, '0'),
    s: (totalSeconds % 60).toString().padStart(2, '0'),
  }
}

// Transparent version of ANY css color (hex, rgb, hsl, oklch, var(...)).
export const alpha = (color: string, percent: number) =>
  `color-mix(in oklab, ${color} ${percent}%, transparent)`

// Ring color — local to this page (no dependency on timer-constants).
// Uses the theme's primary color and shifts toward red during the last 20% of the time.
export const RING_COLOR = 'var(--color-primary)'

export const getRingColor = (color: string, progress: number) => {
  const LOW = 0.2
  if (progress >= LOW) return color
  const mix = Math.round((1 - progress / LOW) * 100)
  return `color-mix(in oklab, ${color}, oklch(0.65 0.22 25) ${mix}%)`
}

// ============================================
// Not Found Timer Hook
// ============================================

/**
 * The real countdown is wall-clock based (`endsAt`), exactly like the main timer:
 *  - `seconds` is refreshed 4x per second for the digits,
 *  - the ring itself is animated per frame by <RingProgress> from `endsAt`,
 *  - `progress` is the static value used while the timer is not running.
 */
export function useNotFoundTimer() {
  const router = useRouter()

  const [status, setStatus] = useState<Status>('counting')
  const [seconds, setSeconds] = useState(REDIRECT_SECONDS)

  // Time left (ms) while the timer is NOT running (initial / paused / finished)
  const [remainingMs, setRemainingMs] = useState(TOTAL_MS)

  // Wall-clock end time while running. `null` on the server and while paused,
  // so nothing time-dependent is rendered during hydration.
  const [endsAt, setEndsAt] = useState<number | null>(null)

  // Timer references
  const endTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const redirectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Same deadline as `endsAt`, readable from callbacks without stale closures
  const deadlineRef = useRef(0)

  // Prevent duplicate completion
  const completedRef = useRef(false)

  // True when the countdown has finished
  const isFinished = status === 'redirecting' || status === 'expired'

  // Complete the countdown
  const completeCountdown = useCallback(
    (shouldRedirect: boolean) => {
      if (completedRef.current) return

      completedRef.current = true

      if (endTimerRef.current) {
        clearTimeout(endTimerRef.current)
      }

      setEndsAt(null)
      setRemainingMs(0)
      setSeconds(0)

      if (!shouldRedirect) {
        setStatus('expired')
        return
      }

      setStatus('redirecting')

      redirectTimeoutRef.current = setTimeout(() => {
        router.push('/')
      }, COMPLETE_DELAY_MS)
    },
    [router],
  )

  // Start or resume the countdown for `ms` milliseconds
  const startCountdown = useCallback(
    (ms: number) => {
      if (endTimerRef.current) {
        clearTimeout(endTimerRef.current)
      }

      // Save the real end time
      deadlineRef.current = Date.now() + ms
      setEndsAt(deadlineRef.current)

      // Stay on the page if the countdown ended while the tab was hidden
      endTimerRef.current = setTimeout(() => {
        completeCountdown(!document.hidden)
      }, ms)
    },
    [completeCountdown],
  )

  // Initialize and clean up the countdown
  useEffect(() => {
    completedRef.current = false

    startCountdown(TOTAL_MS)

    return () => {
      if (endTimerRef.current) {
        clearTimeout(endTimerRef.current)
      }

      if (redirectTimeoutRef.current) {
        clearTimeout(redirectTimeoutRef.current)
      }
    }
  }, [startCountdown])

  // Update the digits using the real clock
  useEffect(() => {
    if (status !== 'counting' || endsAt === null) return

    const id = setInterval(() => {
      const remaining = (endsAt - Date.now()) / 1000

      setSeconds(clamp(Math.ceil(remaining), 0, REDIRECT_SECONDS))
    }, 250)

    return () => clearInterval(id)
  }, [status, endsAt])

  // If the deadline passed while the tab was in the background, stay on the page
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden || status !== 'counting') return

      if (deadlineRef.current - Date.now() <= 0) {
        completeCountdown(false)
      }
    }

    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [status, completeCountdown])

  // Pause the countdown
  const pauseRedirect = useCallback(() => {
    if (endTimerRef.current) {
      clearTimeout(endTimerRef.current)
    }

    // Calculate the remaining time using the real clock
    const remaining = clamp(deadlineRef.current - Date.now(), 0, TOTAL_MS)

    setRemainingMs(remaining)
    setSeconds(Math.ceil(remaining / 1000))
    setEndsAt(null)
    setStatus('paused')
  }, [])

  // Resume the countdown
  const resumeRedirect = useCallback(() => {
    setStatus('counting')
    startCountdown(remainingMs)
  }, [remainingMs, startCountdown])

  // Toggle pause/resume
  const togglePause = useCallback(() => {
    if (status === 'counting') {
      playUiSound('pause')
      pauseRedirect()
    } else if (status === 'paused') {
      playUiSound('start')
      resumeRedirect()
    }
  }, [status, pauseRedirect, resumeRedirect])

  // Update the browser tab title
  useEffect(() => {
    const { m, s } = formatTime(seconds)
    const label = status === 'paused' ? 'Paused' : status === 'expired' ? 'Time’s up' : `${m}:${s}`

    document.title = `404 · ${label} | PomodoroFlow`
  }, [seconds, status])

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Ignore modifier keys
      if (e.metaKey || e.ctrlKey || e.altKey) return

      const target = e.target as HTMLElement

      // Ignore shortcuts while typing
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
        return
      }

      if (e.code === 'Space') {
        // Preserve native button and link behavior
        if (target.tagName === 'BUTTON' || target.tagName === 'A') return

        e.preventDefault()

        if (!e.repeat) {
          togglePause()
        }

        return
      }

      const key = e.key.toLowerCase()

      if (key === 'h') {
        playUiSound('click')
        router.push('/')
      } else if (key === 'b' && status === 'expired') {
        playUiSound('click')
        window.history.back()
      }
    }

    window.addEventListener('keydown', onKeyDown)

    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [router, togglePause, status])

  return {
    status,
    seconds,
    endsAt,
    progress: remainingMs / TOTAL_MS,
    isFinished,
    pauseRedirect,
    resumeRedirect,
    togglePause,
  }
}
