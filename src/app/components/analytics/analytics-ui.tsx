import type { ReactNode } from 'react'
import { useTooltipsEnabled } from '../ui/tooltip'
import {
  COLOR_BACKGROUND,
  COLOR_BORDER,
  COLOR_MUTED,
  COLOR_PRIMARY,
  COLOR_SECONDARY,
  MONO_FONT,
  Y_AXIS_WIDTH,
  type LegendItem,
  type TipView,
} from './analytics-logic'

// ═════════════════════════════════════════════════════════════════════════════
// TabBody
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Every tab = one description row (always in the same place) + a content area of
 * the same height.
 *
 * Narrow-card behavior of the description row:
 *   1. `description` takes only the space the legend leaves (basis-0), so it is the
 *      first thing to be truncated with "…" and then disappear.
 *   2. Only then does the `aside` (legend) start to shrink (see SeriesLegend).
 */
export function TabBody({
  description,
  aside,
  height,
  label,
  children,
}: {
  description: ReactNode
  aside?: ReactNode
  height: number
  /** Accessible summary for chart content (omit when children are already labelled). */
  label?: string
  children: ReactNode
}) {
  return (
    <div className="min-w-0">
      <div className="flex h-5 min-w-0 items-center gap-2">
        <p className="min-w-0 flex-1 basis-0 truncate text-xs text-muted-foreground">
          {description}
        </p>
        {aside}
      </div>
      <div
        className="mt-4 min-w-0"
        style={{ height }}
        role={label ? 'img' : undefined}
        aria-label={label}
      >
        {children}
      </div>
    </div>
  )
}

// ═════════════════════════════════════════════════════════════════════════════
// SeriesLegend
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Legend that degrades gracefully on very small cards:
 *   - the root can shrink (`min-w-0 shrink`) and clips its overflow, so it never
 *     leaves the card;
 *   - every label is `truncate`: text becomes "…" and then disappears completely;
 *   - the markers are `shrink-0`, so in the end only the shapes remain.
 */
export function SeriesLegend({ items }: { items: readonly LegendItem[] }) {
  return (
    <div className="flex h-4 min-w-0 shrink items-center gap-2 overflow-hidden px-px text-[0.65rem] leading-none text-muted-foreground @[22rem]:gap-3 @[22rem]:text-[0.7rem]">
      {items.map(({ label, short, color, marker = 'square' }) => (
        <span key={label} className="flex h-full min-w-0 shrink items-center gap-1.5">
          <span
            aria-hidden="true"
            className={
              marker === 'square'
                ? 'block h-2 w-2 shrink-0 rounded-[2px] ring-1 ring-border'
                : 'block h-2.5 w-2.5 shrink-0 rounded-full'
            }
            style={
              marker === 'ring'
                ? { backgroundColor: COLOR_BACKGROUND, boxShadow: `inset 0 0 0 1.5px ${color}` }
                : { backgroundColor: color }
            }
          />
          {short ? (
            <>
              <span className="min-w-0 truncate leading-none @[22rem]:hidden">{short}</span>
              <span className="hidden min-w-0 truncate leading-none @[22rem]:block">{label}</span>
            </>
          ) : (
            <span className="min-w-0 truncate leading-none">{label}</span>
          )}
        </span>
      ))}
    </div>
  )
}

// ═════════════════════════════════════════════════════════════════════════════
// Tooltip
// ═════════════════════════════════════════════════════════════════════════════

export function TipCard({ view }: { view: TipView }) {
  return (
    <div className="min-w-40 max-w-60 rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-md">
      <p className="truncate text-xs font-semibold text-foreground">{view.title}</p>
      {view.subtitle && (
        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{view.subtitle}</p>
      )}
      <dl className="mt-2 space-y-1 border-t border-border pt-2">
        {view.rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-4 text-xs">
            <dt className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
              {row.swatch && (
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-[2px] ring-1 ring-border"
                  style={{ backgroundColor: row.swatch }}
                />
              )}
              <span className="truncate">{row.label}</span>
            </dt>
            <dd className="shrink-0 font-semibold tabular-nums text-foreground" style={MONO_FONT}>
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
      {view.footer && (
        <p className="mt-2 border-t border-border pt-2 text-[11px] text-muted-foreground">
          {view.footer}
        </p>
      )}
    </div>
  )
}

/** Recharts hands `active` / `payload` to the element given as Tooltip `content`. */
export function ChartTip<T>({
  active,
  payload,
  render,
}: {
  active?: boolean
  payload?: ReadonlyArray<{ payload?: T }>
  render: (d: T) => TipView
}) {
  const enabled = useTooltipsEnabled()
  const d = payload?.[0]?.payload
  if (!enabled || !active || !d) return null
  return <TipCard view={render(d)} />
}

// ═════════════════════════════════════════════════════════════════════════════
// Recharts shared props
// ═════════════════════════════════════════════════════════════════════════════

export const TIP_WRAPPER = { outline: 'none', zIndex: 50 } as const
export const LINE_CURSOR = { stroke: COLOR_BORDER } as const
export const BAR_CURSOR = { fill: COLOR_SECONDARY, opacity: 0.5 } as const

const axisTick = (size: number) => ({ fontSize: size, fill: COLOR_MUTED })

export const xAxisProps = (tickSize: number) =>
  ({ tick: axisTick(tickSize), axisLine: false, tickLine: false }) as const

export const yAxisProps = (tickSize: number, integersOnly = false) =>
  ({
    width: Y_AXIS_WIDTH,
    allowDecimals: !integersOnly,
    tick: axisTick(tickSize),
    axisLine: false,
    tickLine: false,
  }) as const

// ═════════════════════════════════════════════════════════════════════════════
// Line / area dots (Monthly + History)
//   filled primary dot = there was activity · hollow muted ring = none.
// ═════════════════════════════════════════════════════════════════════════════

const DOT_RADIUS = 3
const DOT_RING_WIDTH = 1.5
const ACTIVE_DOT_RADIUS = 5
const ACTIVE_DOT_HALO_RADIUS = 9
const ACTIVE_DOT_BORDER_WIDTH = 2
const ACTIVE_DOT_HALO_OPACITY = 0.18

interface DotRenderProps {
  cx?: number
  cy?: number
  index?: number
  payload?: { sessions: number }
}

const isEmptyPoint = (payload: DotRenderProps['payload']) => payload?.sessions === 0

export function renderDot({ cx, cy, index, payload }: DotRenderProps) {
  if (cx == null || cy == null) return <g key={index} />
  if (isEmptyPoint(payload)) {
    return (
      <circle
        key={index}
        cx={cx}
        cy={cy}
        r={DOT_RADIUS}
        fill={COLOR_BACKGROUND}
        stroke={COLOR_MUTED}
        strokeWidth={DOT_RING_WIDTH}
      />
    )
  }
  return <circle key={index} cx={cx} cy={cy} r={DOT_RADIUS} fill={COLOR_PRIMARY} />
}

export function renderActiveDot({ cx, cy, payload }: DotRenderProps) {
  if (cx == null || cy == null) return <g />
  const color = isEmptyPoint(payload) ? COLOR_MUTED : COLOR_PRIMARY
  return (
    <g>
      <circle
        cx={cx}
        cy={cy}
        r={ACTIVE_DOT_HALO_RADIUS}
        fill={color}
        fillOpacity={ACTIVE_DOT_HALO_OPACITY}
      />
      <circle
        cx={cx}
        cy={cy}
        r={ACTIVE_DOT_RADIUS}
        fill={color}
        stroke={COLOR_BACKGROUND}
        strokeWidth={ACTIVE_DOT_BORDER_WIDTH}
      />
    </g>
  )
}
