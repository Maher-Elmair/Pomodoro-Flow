import { afterEach, beforeEach, expect, vi } from 'vitest'

/**
 * Console guard for the unit tests.
 *
 * Every console.warn and console.error call made while a test runs is captured instead of
 * being printed. A test that deliberately provokes a log line must claim it with
 * `expectConsole`, which also asserts that the line was really produced. Any line that is
 * still unclaimed when the test ends fails that test, so a new, unexpected warning or error
 * can never scroll past unnoticed.
 */

type Level = 'warn' | 'error'

interface Entry {
  level: Level
  text: string
}

const captured: Entry[] = []

const format = (args: unknown[]) =>
  args
    .map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.message : String(a)))
    .join(' ')

beforeEach(() => {
  captured.length = 0
  for (const level of ['warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      captured.push({ level, text: format(args) })
    })
  }
})

afterEach(() => {
  const unclaimed = captured.splice(0)
  vi.restoreAllMocks()
  if (unclaimed.length > 0) {
    const lines = unclaimed.map((e) => `  console.${e.level}: ${e.text}`).join('\n')
    throw new Error(`Unexpected console output during the test:\n${lines}`)
  }
})

/**
 * Claims console output that the current test expects. Fails when no matching call was made.
 * Returns the number of claimed calls so a test can assert that a line is logged only once.
 */
export function expectConsole(level: Level, pattern: RegExp | string): number {
  const matches = (e: Entry) =>
    e.level === level &&
    (typeof pattern === 'string' ? e.text.includes(pattern) : pattern.test(e.text))
  const claimed = captured.filter(matches)
  expect(claimed.length, `expected console.${level} matching ${String(pattern)}`).toBeGreaterThan(0)
  for (const entry of claimed) captured.splice(captured.indexOf(entry), 1)
  return claimed.length
}
