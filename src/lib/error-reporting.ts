type ErrorReportOptions = {
  mechanism?: 'manual' | 'onerror' | 'unhandledrejection' | 'react_error_boundary'
  handled?: boolean
  severity?: 'error' | 'warning' | 'info'
}

export function reportError(
  error: unknown,
  context: Record<string, unknown> = {},
  _options?: ErrorReportOptions,
): void {
  void _options
  if (typeof window === 'undefined') return

  try {
    console.error('[app:error]', error, context)
  } catch {
    /* ignore */
  }
}
