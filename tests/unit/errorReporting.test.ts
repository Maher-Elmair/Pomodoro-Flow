import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The module touches window.location only, so a minimal stub is enough for the node environment.
function installWindow() {
  vi.stubGlobal('window', {
    location: {
      origin: 'https://app.example',
      pathname: '/page',
      search: '?token=secret',
      hash: '#x',
    },
  })
}

describe('reportError', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>

  beforeEach(async () => {
    installWindow()
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-19T10:00:00Z'))
    const mod = await import('@/lib/error-reporting')
    mod.resetErrorReportingState()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    errorSpy.mockRestore()
  })

  it('returns the server digest when one exists', async () => {
    const { reportError } = await import('@/lib/error-reporting')
    const err = Object.assign(new Error('boom-digest'), { digest: 'abc123' })
    expect(reportError(err)).toBe('abc123')
  })

  it('returns a generated client id when there is no digest', async () => {
    const { reportError } = await import('@/lib/error-reporting')
    expect(reportError(new Error('boom-client'))).toMatch(/^C-[0-9A-F]{8}$/)
  })

  it('uses the id supplied by the caller so the screen and the log agree', async () => {
    const { reportError } = await import('@/lib/error-reporting')
    expect(reportError(new Error('boom-supplied'), { errorId: 'C-DEADBEEF' })).toBe('C-DEADBEEF')
  })

  it('never reports the same error instance twice', async () => {
    const { reportError } = await import('@/lib/error-reporting')
    const err = new Error('same-instance')
    expect(reportError(err)).not.toBeNull()
    expect(reportError(err)).toBeNull()
  })

  it('de-duplicates identical thrown strings inside the window and allows them later', async () => {
    const { reportError } = await import('@/lib/error-reporting')
    expect(reportError('plain string failure')).not.toBeNull()
    expect(reportError('plain string failure')).toBeNull()
    vi.advanceTimersByTime(11_000)
    expect(reportError('plain string failure')).not.toBeNull()
  })

  it('throttles floods of distinct errors', async () => {
    const { reportError } = await import('@/lib/error-reporting')
    const results = Array.from({ length: 30 }, (_, i) => reportError(`distinct ${i}`))
    expect(results.filter((r) => r !== null)).toHaveLength(20)
  })

  it('ignores errors that come from browser extensions', async () => {
    const { reportError } = await import('@/lib/error-reporting')
    const err = new Error('ext')
    err.stack = 'Error: ext\n    at chrome-extension://abc/content.js:1:1'
    expect(reportError(err)).toBeNull()
    expect(reportError('x', { source: 'moz-extension://abc/inject.js' })).toBeNull()
  })

  it('strips the query string and hash from the reported url', async () => {
    const { reportError } = await import('@/lib/error-reporting')
    reportError(new Error('url-check'))
    const payload = errorSpy.mock.calls[0][2] as { url: string }
    expect(payload.url).toBe('https://app.example/page')
  })

  it('does nothing on the server', async () => {
    vi.unstubAllGlobals()
    const { reportError } = await import('@/lib/error-reporting')
    expect(reportError(new Error('server'))).toBeNull()
  })
})
