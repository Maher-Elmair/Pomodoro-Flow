export type ErrorReportOptions = {
  mechanism?: 'manual' | 'onerror' | 'unhandledrejection' | 'react_error_boundary'
  handled?: boolean
  severity?: 'error' | 'warning' | 'info'
}

export type ErrorPayload = {
  name: string
  message: string
  stack: string | undefined
  digest: string | undefined
  mechanism: NonNullable<ErrorReportOptions['mechanism']>
  handled: boolean
  severity: NonNullable<ErrorReportOptions['severity']>
  context: Record<string, unknown>
  url: string
  timestamp: string
}

/** Maximum number of reports accepted inside one throttle window. */
const MAX_REPORTS_PER_WINDOW = 20
const THROTTLE_WINDOW_MS = 60_000

/** An identical report (same name and message) is ignored for this long. */
const DEDUPE_WINDOW_MS = 10_000
const MAX_DEDUPE_ENTRIES = 100

// Objects already reported, so the same error instance is never logged twice
// (React Strict Mode runs effects twice in development).
const reported = new WeakSet<object>()

// Fingerprints of recent reports. Covers thrown strings and fresh Error instances
// that describe the same failure, which the WeakSet cannot detect.
const recent = new Map<string, number>()

let windowStart = 0
let windowCount = 0

type NormalizedError = Pick<ErrorPayload, 'name' | 'message' | 'stack' | 'digest'>

function normalize(error: unknown): NormalizedError {
  if (error instanceof Error) {
    const { digest } = error as Error & { digest?: string }
    return { name: error.name, message: error.message, stack: error.stack, digest }
  }

  return {
    name: 'NonErrorThrown',
    message: typeof error === 'string' ? error : safeStringify(error),
    stack: undefined,
    digest: undefined,
  }
}

function safeStringify(value: unknown) {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/**
 * Returns true for errors that originate outside the application, such as browser
 * extensions injecting scripts. They are noise for the application owner.
 */
function isExternalNoise(error: NormalizedError, context: Record<string, unknown>): boolean {
  const source = typeof context.source === 'string' ? context.source : ''
  if (/^(chrome|moz|safari-web)-extension:\/\//.test(source)) return true
  if (error.stack && /(chrome|moz|safari-web)-extension:\/\//.test(error.stack)) return true
  // Harmless browser notifications, not real failures.
  if (error.message.includes('ResizeObserver loop')) return true
  return false
}

function fingerprint(error: NormalizedError): string {
  return `${error.name}|${error.message}`
}

/** Records a fingerprint and reports whether it was already seen inside the dedupe window. */
function isDuplicate(key: string, now: number): boolean {
  const last = recent.get(key)
  if (last !== undefined && now - last < DEDUPE_WINDOW_MS) return true

  if (recent.size >= MAX_DEDUPE_ENTRIES) {
    const oldest = recent.keys().next().value
    if (oldest !== undefined) recent.delete(oldest)
  }
  recent.delete(key)
  recent.set(key, now)
  return false
}

/** Fixed-window rate limiter that protects the console and any future transport. */
function isThrottled(now: number): boolean {
  if (now - windowStart >= THROTTLE_WINDOW_MS) {
    windowStart = now
    windowCount = 0
  }
  windowCount += 1
  return windowCount > MAX_REPORTS_PER_WINDOW
}

/** The query string and hash can carry tokens or personal data, so only the path is reported. */
function sanitizedUrl(): string {
  const { origin, pathname } = window.location
  return `${origin}${pathname}`
}

/**
 * Builds a short identifier the user can quote to support when the server did not
 * provide a digest (client-only failures have no server log line to match).
 */
export function createClientErrorId(): string {
  const bytes = new Uint8Array(4)
  try {
    crypto.getRandomValues(bytes)
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `C-${hex.toUpperCase()}`
}

/** Test hook: clears the in-memory dedupe and throttle state. */
export function resetErrorReportingState(): void {
  recent.clear()
  windowStart = 0
  windowCount = 0
}

/**
 * Single entry point for client-side error reporting.
 *
 * Used by error.tsx, global-error.tsx and instrumentation-client.ts.
 * Reports are de-duplicated, throttled and stripped of query strings before
 * they leave this function. Today the payload is written to the console; to add
 * a monitoring service (Sentry, etc.), send `payload` where the TODO is and
 * nothing else in the application has to change.
 *
 * @returns an identifier for the report (the server digest when present,
 *          otherwise a generated client id), or null when nothing was reported.
 */
export function reportError(
  error: unknown,
  context: Record<string, unknown> = {},
  options: ErrorReportOptions = {},
): string | null {
  if (typeof window === 'undefined') return null

  try {
    if (typeof error === 'object' && error !== null) {
      if (reported.has(error)) return null
      reported.add(error)
    }

    const normalized = normalize(error)
    if (isExternalNoise(normalized, context)) return null

    const now = Date.now()
    if (isDuplicate(fingerprint(normalized), now)) return null
    if (isThrottled(now)) return null

    const { mechanism = 'manual', handled = true, severity = 'error' } = options

    const payload: ErrorPayload = {
      ...normalized,
      mechanism,
      handled,
      severity,
      context,
      url: sanitizedUrl(),
      timestamp: new Date(now).toISOString(),
    }

    const log =
      severity === 'error' ? console.error : severity === 'warning' ? console.warn : console.info

    // The original error is passed as-is so DevTools can show its stack.
    log(`[app:${severity}]`, error, payload)

    // TODO: send `payload` to the monitoring service here.

    const suppliedId = typeof context.errorId === 'string' ? context.errorId : undefined
    return payload.digest ?? suppliedId ?? createClientErrorId()
  } catch {
    // Reporting must never throw.
    return null
  }
}
