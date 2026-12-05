// ═════════════════════════════════════════════════════════════════════════════
// Shared by PomodoroTimer.tsx and SessionFlowViz.tsx
// ═════════════════════════════════════════════════════════════════════════════

/** Focus sessions before a long break. */
export const CYCLE_LENGTH = 4

/** One accent color per timer mode. Everything that "follows the tab" reads from here. */
export const MODE_COLORS = {
  pomodoro: 'var(--color-primary)',
  shortBreak: '#22c55e',
  longBreak: '#818cf8',
} as const

/** `color` at `percent`% opacity. Works with CSS variables and hex colors alike. */
export const withAlpha = (color: string, percent: number) =>
  `color-mix(in oklab, ${color} ${percent}%, transparent)`

// The ring turns amber and then red as the remaining time shrinks.
export const RING_WARNING_COLOR = '#f59e0b'
export const RING_CRITICAL_COLOR = '#ef4444'
export const RING_WARNING_AT = 0.4 // 40% of the time left
export const RING_CRITICAL_AT = 0.15 // 15% of the time left

export const getRingColor = (modeColor: string, progress: number) => {
  if (progress <= RING_CRITICAL_AT) return RING_CRITICAL_COLOR
  if (progress <= RING_WARNING_AT) return RING_WARNING_COLOR
  return modeColor
}
