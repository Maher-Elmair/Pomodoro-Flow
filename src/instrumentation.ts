import type { Instrumentation } from 'next'

/**
 * Removes the query string and hash from a request path. Query strings can carry
 * tokens or personal data and must not end up in server logs.
 */
function stripQuery(path: string): string {
  const cut = path.search(/[?#]/)
  return cut === -1 ? path : path.slice(0, cut)
}

/**
 * Called by Next.js whenever a server component, route handler, server action or
 * middleware throws. `error.digest` is the same identifier the user sees on the error
 * page, so a support message can be matched to the log line written here.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  const err = error as Error & { digest?: string }

  console.error(
    '[app:server-error]',
    JSON.stringify({
      digest: err.digest,
      name: err.name,
      message: err.message,
      method: request.method,
      path: stripQuery(request.path),
      routePath: context.routePath,
      routeType: context.routeType,
      routerKind: context.routerKind,
      renderSource: context.renderSource,
      timestamp: new Date().toISOString(),
    }),
    err.stack,
  )

  // TODO: forward to the monitoring service here (e.g. Sentry.captureRequestError).
}
