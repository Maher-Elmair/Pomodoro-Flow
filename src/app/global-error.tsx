'use client'

import { useEffect, useState } from 'react'
import { createClientErrorId, reportError } from '@/lib/error-reporting'

// global-error replaces the ROOT layout, so Tailwind, the theme provider, fonts and every
// shared component are NOT available here. That is why this file is self-contained:
// plain HTML + one <style> block, no next/link (the router itself may be what failed),
// and light/dark from the operating system instead of the app theme.

const CSS = `
  :root {
    color-scheme: dark light;
    --bg: #0a0a0a;
    --fg: #fafafa;
    --muted: #a1a1aa;
    --border: #27272a;
    --accent: #ef4444;
    --btn-bg: #fafafa;
    --btn-fg: #0a0a0a;
  }
  @media (prefers-color-scheme: light) {
    :root {
      --bg: #fafafa;
      --fg: #0a0a0a;
      --muted: #52525b;
      --border: #d4d4d8;
      --btn-bg: #0a0a0a;
      --btn-fg: #fafafa;
    }
  }
  * { box-sizing: border-box; }
  html, body {
    height: 100%;
    margin: 0;
    overflow: hidden;
    background: var(--bg);
    color: var(--fg);
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    -webkit-text-size-adjust: 100%;
  }
  .wrap {
    position: fixed;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: max(1rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right))
      max(1rem, env(safe-area-inset-bottom)) max(1rem, env(safe-area-inset-left));
  }
  .card { width: 100%; max-width: 26rem; text-align: center; }
  .icon {
    width: clamp(3rem, 20vmin, 6rem);
    height: clamp(3rem, 20vmin, 6rem);
    margin: 0 auto 1rem;
    display: block;
  }
  h1 { margin: 0; font-size: clamp(1.05rem, 4vmin, 1.4rem); font-weight: 600; letter-spacing: -0.01em; }
  p { margin: 0.5rem 0 0; color: var(--muted); font-size: clamp(0.8rem, 2.6vmin, 0.95rem); line-height: 1.5; }
  .actions { margin-top: 1.5rem; display: flex; flex-wrap: wrap; justify-content: center; gap: 0.5rem; }
  .btn {
    display: inline-flex; align-items: center; justify-content: center;
    min-height: 2.5rem; padding: 0.5rem 1.1rem;
    border-radius: 0.5rem; border: 1px solid var(--border);
    background: transparent; color: var(--fg);
    font: inherit; font-size: 0.875rem; font-weight: 500;
    text-decoration: none; cursor: pointer;
    transition: filter 0.15s, background-color 0.15s;
  }
  .btn:hover { background: color-mix(in srgb, var(--fg) 8%, transparent); }
  .btn.primary { background: var(--btn-bg); color: var(--btn-fg); border-color: var(--btn-bg); }
  .btn.primary:hover { filter: brightness(0.92); background: var(--btn-bg); }
  .btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .id { margin-top: 1rem; color: var(--muted); font-size: 0.75rem; }
  .id code { color: var(--fg); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; user-select: all; word-break: break-all; }
  @media (max-height: 440px) { .desc, .id { display: none; } .actions { margin-top: 1rem; } }
  @media (max-height: 340px) { .icon { display: none; } }
  @media (prefers-reduced-motion: reduce) { .btn { transition: none; } }
`

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  // Client-only failures have no server digest, so a generated id is shown instead.
  const [clientErrorId] = useState(createClientErrorId)
  const errorId = error.digest ?? clientErrorId

  useEffect(() => {
    reportError(
      error,
      { boundary: 'global_error', digest: error.digest, errorId },
      { mechanism: 'react_error_boundary', handled: true, severity: 'error' },
    )
  }, [error, errorId])

  return (
    <html lang="en">
      <body>
        <style>{CSS}</style>

        <main className="wrap">
          <div className="card" role="alert">
            <svg className="icon" viewBox="0 0 256 256" aria-hidden="true">
              <circle
                cx="128"
                cy="128"
                r="108"
                fill="none"
                stroke="var(--border)"
                strokeWidth="5"
              />
              <circle
                cx="128"
                cy="128"
                r="108"
                fill="none"
                stroke="var(--accent)"
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray="529 679"
                transform="rotate(-90 128 128)"
              />
              <path d="M128 72v70" stroke="var(--fg)" strokeWidth="9" strokeLinecap="round" />
              <circle cx="128" cy="172" r="6" fill="var(--fg)" />
            </svg>

            <h1>This page didn&apos;t load</h1>
            <p className="desc">
              Something went wrong on our end. You can try again, reload the page or head back home.
            </p>

            <div className="actions">
              <button type="button" className="btn primary" onClick={() => retry()}>
                Try again
              </button>
              <button type="button" className="btn" onClick={() => window.location.reload()}>
                Reload page
              </button>
              {/* A plain link on purpose: the app router may not be working. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a className="btn" href="/">
                Go home
              </a>
            </div>

            <div className="id">
              Error ID: <code>{errorId}</code>
            </div>
          </div>
        </main>
      </body>
    </html>
  )
}
