// ─────────────────────────────────────────────────────────────────────────────
// Supabase availability probe.
//
// The generated Supabase client cannot be edited, so availability detection
// lives here as an additive wrapper:
//  • one cheap HEAD/count query with a 4s abort timeout
//  • re-probe every 30s ONLY while unavailable (no battery/data drain)
//  • immediate re-probe when the tab becomes visible again or the browser
//    reports it came back online
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '@/integrations/supabase/client'

export type SupabaseHealth = 'unknown' | 'available' | 'unavailable'

const PROBE_TIMEOUT_MS = 4000
const RECHECK_MS = 30000

let currentHealth: SupabaseHealth = 'unknown'
let inFlight: Promise<SupabaseHealth> | null = null
let recheckTimer: ReturnType<typeof setInterval> | null = null
let wired = false

const listeners = new Set<(h: SupabaseHealth) => void>()

export function getSupabaseHealth(): SupabaseHealth {
  return currentHealth
}

export function subscribeSupabaseHealth(listener: (h: SupabaseHealth) => void): () => void {
  listeners.add(listener)
  listener(currentHealth)
  return () => {
    listeners.delete(listener)
  }
}

function setHealth(next: SupabaseHealth) {
  if (next === currentHealth) return
  currentHealth = next
  listeners.forEach((l) => {
    try {
      l(next)
    } catch {
      /* a listener throwing must not break the probe loop */
    }
  })
  syncRecheckTimer()
}

function syncRecheckTimer() {
  if (typeof window === 'undefined') return
  const shouldPoll = currentHealth !== 'available'
  if (shouldPoll && !recheckTimer) {
    recheckTimer = setInterval(() => {
      void checkSupabaseHealth()
    }, RECHECK_MS)
  } else if (!shouldPoll && recheckTimer) {
    clearInterval(recheckTimer)
    recheckTimer = null
  }
}

/** Runs a lightweight probe; concurrent calls share one in-flight request. */
export function checkSupabaseHealth(): Promise<SupabaseHealth> {
  if (inFlight) return inFlight
  inFlight = (async (): Promise<SupabaseHealth> => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return 'unavailable'
    }
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
    try {
      const { error } = await supabase
        .from('tasks')
        .select('id', { head: true, count: 'exact' })
        .limit(1)
        .abortSignal(controller.signal)
      // A permission/RLS error still proves the service answered.
      if (
        error &&
        (error.message?.includes('Failed to fetch') || error.message?.includes('aborted'))
      ) {
        return 'unavailable'
      }
      return 'available'
    } catch {
      return 'unavailable'
    } finally {
      clearTimeout(timeout)
    }
  })()

  return inFlight.then((h) => {
    inFlight = null
    setHealth(h)
    return h
  })
}

/** Idempotent: wires visibility/online triggers and runs the first probe. */
export function startHealthMonitor(): void {
  if (typeof window === 'undefined' || wired) return
  wired = true
  window.addEventListener('online', () => void checkSupabaseHealth())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && currentHealth !== 'available') {
      void checkSupabaseHealth()
    }
  })
  void checkSupabaseHealth()
  syncRecheckTimer()
}

/** Wraps a promise with a hard timeout so UI never hangs indefinitely. */
export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message = 'Request timed out',
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
