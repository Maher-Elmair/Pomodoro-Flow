import { useEffect, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useStore } from '../stores/useStore'

/**
 * Optional idle guard: when the user stops interacting with the page for
 * `idleTimeoutMinutes`, a running focus session is paused so the time is not
 * silently counted as focus. Disabled by default.
 */
export function useIdleDetection(): void {
  const { enabled, timeoutMinutes, isRunning, setIsRunning } = useStore(
    useShallow((s) => ({
      enabled: s.settings.idleDetectionEnabled,
      timeoutMinutes: s.settings.idleTimeoutMinutes,
      isRunning: s.isRunning,
      setIsRunning: s.setIsRunning,
    })),
  )
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    if (!enabled || !isRunning) return

    const ms = Math.max(1, timeoutMinutes) * 60_000
    const arm = () => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        if (useStore.getState().isRunning) setIsRunning(false)
      }, ms)
    }

    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel', 'focus'] as const
    for (const e of events) window.addEventListener(e, arm, { passive: true })
    document.addEventListener('visibilitychange', arm)
    arm()

    return () => {
      if (timer.current) clearTimeout(timer.current)
      for (const e of events) window.removeEventListener(e, arm)
      document.removeEventListener('visibilitychange', arm)
    }
  }, [enabled, timeoutMinutes, isRunning, setIsRunning])
}
