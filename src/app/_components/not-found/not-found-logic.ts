
'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  animate,
  useMotionValue,
  type Variants,
} from 'motion/react'

// ============================================
// Configuration
// ============================================

// Countdown configuration
export const REDIRECT_SECONDS = 60
export const COMPLETE_DELAY_MS = 700

// Path display configuration
export const MAX_PATH_CHARS = 12

// Clock ticks
export const TICKS = Array.from({ length: 60 }, (_, i) => i)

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

// Convert seconds to mm:ss
export function formatTime(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60

  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

// Deterministic random generator for consistent server/client output
function mulberry32(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0

    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Floating background particles
const rand = mulberry32(404)

export const PARTICLES = Array.from({ length: 8 }, (_, i) => ({
  id: i,
  x: Math.round(rand() * 100),
  y: Math.round(rand() * 100),
  size: 3 + Math.round(rand() * 3),
  duration: 6 + Math.round(rand() * 6),
  delay: Math.round(rand() * 4),
  drift: 16 + Math.round(rand() * 24),
}))

// ============================================
// Not Found Timer Hook
// ============================================

export function useNotFoundTimer() {
  const router = useRouter()

  const [status, setStatus] = useState<Status>('counting')
  const [seconds, setSeconds] = useState(REDIRECT_SECONDS)

  // Animation and timer references
  const controlsRef = useRef<ReturnType<typeof animate> | null>(null)
  const endTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const redirectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Real countdown deadline
  const deadlineRef = useRef(0)

  // Prevent duplicate completion
  const completedRef = useRef(false)

  // Visual countdown value
  const elapsed = useMotionValue(0)

  // True when the countdown has finished
  const isFinished = status === 'redirecting' || status === 'expired'

  // Complete the countdown
  const completeCountdown = useCallback(
    (shouldRedirect: boolean) => {
      if (completedRef.current) return

      completedRef.current = true

      controlsRef.current?.stop()

      if (endTimerRef.current) {
        clearTimeout(endTimerRef.current)
      }

      elapsed.set(REDIRECT_SECONDS)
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
    [elapsed, router],
  )

  // Start or resume the countdown
  const startCountdown = useCallback(
    (delay = 0) => {
      controlsRef.current?.stop()

      if (endTimerRef.current) {
        clearTimeout(endTimerRef.current)
      }

      const remaining = REDIRECT_SECONDS - elapsed.get()
      const totalMs = (delay + remaining) * 1000

      // Save the real end time
      deadlineRef.current = Date.now() + totalMs

      // Animate the visual countdown
      controlsRef.current = animate(elapsed, REDIRECT_SECONDS, {
        duration: remaining,
        delay,
        ease: 'linear',
      })

      // Run the actual countdown independently of animation
      endTimerRef.current = setTimeout(() => {
        completeCountdown(!document.hidden)
      }, totalMs)
    },
    [elapsed, completeCountdown],
  )

  // Initialize and clean up the countdown
  useEffect(() => {
    completedRef.current = false

    elapsed.set(0)
    startCountdown(0.3)

    return () => {
      controlsRef.current?.stop()

      if (endTimerRef.current) {
        clearTimeout(endTimerRef.current)
      }

      if (redirectTimeoutRef.current) {
        clearTimeout(redirectTimeoutRef.current)
      }
    }
  }, [elapsed, startCountdown])

  // Update the remaining time using the real clock
  useEffect(() => {
    if (status !== 'counting') return

    const tick = () => {
      const remaining = (deadlineRef.current - Date.now()) / 1000

      setSeconds(clamp(Math.ceil(remaining), 0, REDIRECT_SECONDS))
    }

    const id = setInterval(tick, 250)

    return () => clearInterval(id)
  }, [status])

  // Synchronize the countdown when returning to the tab
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden || status !== 'counting') return

      const remaining = (deadlineRef.current - Date.now()) / 1000

      if (remaining <= 0) {
        // Stay on the page if the countdown expired in another tab
        completeCountdown(false)
        return
      }

      // Synchronize the visual countdown with the real clock
      const elapsedNow = clamp(
        REDIRECT_SECONDS - remaining,
        0,
        REDIRECT_SECONDS,
      )

      controlsRef.current?.stop()

      elapsed.set(elapsedNow)

      controlsRef.current = animate(elapsed, REDIRECT_SECONDS, {
        duration: REDIRECT_SECONDS - elapsedNow,
        ease: 'linear',
      })
    }

    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [status, elapsed, completeCountdown])

  // Pause the countdown
  const pauseRedirect = useCallback(() => {
    controlsRef.current?.stop()

    if (endTimerRef.current) {
      clearTimeout(endTimerRef.current)
    }

    // Calculate the remaining time using the real clock
    const remaining = clamp(
      (deadlineRef.current - Date.now()) / 1000,
      0,
      REDIRECT_SECONDS,
    )

    elapsed.set(REDIRECT_SECONDS - remaining)

    setSeconds(Math.ceil(remaining))
    setStatus('paused')
  }, [elapsed])

  // Resume the countdown
  const resumeRedirect = useCallback(() => {
    setStatus('counting')
    startCountdown()
  }, [startCountdown])

  // Toggle pause/resume
  const togglePause = useCallback(() => {
    if (status === 'counting') {
      pauseRedirect()
    } else if (status === 'paused') {
      resumeRedirect()
    }
  }, [status, pauseRedirect, resumeRedirect])

  // Update the browser tab title
  useEffect(() => {
    const label =
      status === 'paused'
        ? 'Paused'
        : status === 'expired'
          ? 'Time’s up'
          : formatTime(seconds)

    document.title = `404 · ${label} | PomodoroFlow`
  }, [seconds, status])

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Ignore modifier keys
      if (e.metaKey || e.ctrlKey || e.altKey) return

      const target = e.target as HTMLElement

      // Ignore shortcuts while typing
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable
      ) {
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
        router.push('/')
      } else if (key === 'b' && status === 'expired') {
        window.history.back()
      }
    }

    window.addEventListener('keydown', onKeyDown)

    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [router, togglePause, status])

  // Formatted timer label
  const timeLabel =
    status === 'paused'
      ? `Paused · ${formatTime(seconds)}`
      : formatTime(seconds)

  return {
    status,
    seconds,
    elapsed,
    isFinished,
    timeLabel,
    pauseRedirect,
    resumeRedirect,
    togglePause,
  }
}
