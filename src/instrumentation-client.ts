import { reportError } from '@/lib/error-reporting'

// Runs once in the browser before the application hydrates (Next.js client instrumentation).
// It catches failures that no React error boundary can see: event handlers, timers and
// unhandled promise rejections. Filtering, de-duplication and throttling happen inside
// reportError so every entry point shares the same rules.

window.addEventListener('error', (event) => {
  // Resource load failures (img, script) bubble here as plain events without an error object.
  if (!event.error && !event.message) return

  reportError(
    event.error ?? event.message,
    { source: event.filename, line: event.lineno, column: event.colno },
    { mechanism: 'onerror', handled: false },
  )
})

window.addEventListener('unhandledrejection', (event) => {
  reportError(event.reason, {}, { mechanism: 'unhandledrejection', handled: false })
})
