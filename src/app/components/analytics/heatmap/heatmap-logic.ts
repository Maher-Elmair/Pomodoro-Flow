import {
  useCallback,
  useEffect,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { COLOR_PRIMARY, COLOR_SECONDARY, HEATMAP_WEEKS, type Bucket } from '../analytics-logic'

// ═════════════════════════════════════════════════════════════════════════════
// Layout
// ═════════════════════════════════════════════════════════════════════════════

// Per-size layout. The stats strip + grid must fit inside the shared tab height.
// `statCount` = how many stats are shown: on very small cards only "Active days".
// On very wide cards the stats move beside the grid, so the cells can grow.
export interface HeatLayout {
  stats: string
  statCount: number
  cells: string
}

export const HEAT_LAYOUT: Record<Bucket, HeatLayout> = {
  xs: {
    stats: 'h-7 grid-cols-1',
    statCount: 1,
    cells: '[--cell-max:9px] @[60rem]:[--cell-max:15px]',
  },
  sm: {
    stats: 'h-7 grid-cols-4',
    statCount: 4,
    cells: '[--cell-max:11px] @[60rem]:[--cell-max:15px]',
  },
  md: {
    stats: 'h-8 grid-cols-4',
    statCount: 4,
    cells: '[--cell-max:12px] @[60rem]:[--cell-max:15px]',
  },
}

export const LABEL_COL_PX = 20 // width of the weekday-letters column
const CELL_GAP_RATIO = 0.15 // gap between cells, relative to the cell size
const GRID_FIXED_PX = 44 // label column + its gap + breathing room
const GRID_CELL_DIVISOR = Math.ceil(HEATMAP_WEEKS * (1 + CELL_GAP_RATIO)) // 53 cols + gaps = 61

// Cell size is pure CSS (container query units), so the grid is correct on the very
// first paint: no JS measuring, no "small then grows" flash, and it also works while
// the tab is hidden.
export const GRID_VARS = {
  '--cell': `clamp(7px, calc((100cqw - ${GRID_FIXED_PX}px) / ${GRID_CELL_DIVISOR}), var(--cell-max, 15px))`,
  '--gap': `max(1px, calc(var(--cell) * ${CELL_GAP_RATIO}))`,
} as CSSProperties

// ═════════════════════════════════════════════════════════════════════════════
// Colors
// ═════════════════════════════════════════════════════════════════════════════

// Intensity → color, derived from the theme's primary color so it follows the theme.
// Shared by the grid, the tooltip and the "Less … More" legend.
const HEAT_STEPS = [
  { upTo: 2, alpha: 0.2 },
  { upTo: 5, alpha: 0.45 },
  { upTo: 7, alpha: 0.7 },
  { upTo: Infinity, alpha: 1 },
] as const

/** One representative value per intensity level (plus "no activity"). */
export const HEAT_LEGEND = [0, 2, 5, 7, 9] as const

export const heatColor = (sessions: number) => {
  if (sessions <= 0) return COLOR_SECONDARY
  const step = HEAT_STEPS.find((s) => sessions <= s.upTo) ?? HEAT_STEPS[HEAT_STEPS.length - 1]
  return `color-mix(in oklab, ${COLOR_PRIMARY} ${step.alpha * 100}%, transparent)`
}

// ═════════════════════════════════════════════════════════════════════════════
// Hover (one shared tooltip instead of one per cell)
// ═════════════════════════════════════════════════════════════════════════════

export interface HoverState {
  date: string
  sessions: number
  rect: DOMRect
}

export function useHeatmapHover() {
  const [hover, setHover] = useState<HoverState | null>(null)

  const onCell = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    const date = target.dataset?.date
    if (!date) {
      if (e.pointerType === 'mouse') setHover(null) // moved onto a gap or a label
      return
    }
    setHover({ date, sessions: Number(target.dataset.s), rect: target.getBoundingClientRect() })
  }, [])

  const onLeave = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse') setHover(null)
  }, [])

  // Hide on scroll so the tooltip never drifts away from its cell, and when tapping
  // anywhere that is not a heatmap cell (touch).
  const isOpen = hover !== null
  useEffect(() => {
    if (!isOpen) return
    const hide = () => setHover(null)
    const onDown = (e: PointerEvent) => {
      if (!(e.target as HTMLElement | null)?.dataset?.date) hide()
    }
    window.addEventListener('scroll', hide, true)
    document.addEventListener('pointerdown', onDown, true)
    return () => {
      window.removeEventListener('scroll', hide, true)
      document.removeEventListener('pointerdown', onDown, true)
    }
  }, [isOpen])

  return { hover, onCell, onLeave }
}
