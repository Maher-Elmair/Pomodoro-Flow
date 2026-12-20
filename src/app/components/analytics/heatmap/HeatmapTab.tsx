import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  CHART,
  DAY_LABELS,
  formatDateKey,
  MONO_FONT,
  plural,
  buildHeatmap,
  useScrollToEndOnReveal,
  useSessionsByDate,
  useToday,
  type Bucket,
  type HeatCell,
} from '../analytics-logic'
import { useTooltipsEnabled } from '../../ui/tooltip'
import { TabBody, TipCard } from '../analytics-ui'
import {
  GRID_VARS,
  HEAT_LAYOUT,
  HEAT_LEGEND,
  heatColor,
  LABEL_COL_PX,
  useHeatmapHover,
  type HoverState,
} from './heatmap-logic'

// ═════════════════════════════════════════════════════════════════════════════
// Tooltip
// ═════════════════════════════════════════════════════════════════════════════

const TOOLTIP_MARGIN_PX = 8
const TOOLTIP_OFFSET_PX = 6
const HIDDEN_STYLE: CSSProperties = { visibility: 'hidden' }

/**
 * Anchored to the hovered / tapped cell and clamped to the viewport. Its position is
 * written straight to the DOM (before paint), so no extra state is needed.
 */
function HeatmapTooltip({ hover }: { hover: HoverState }) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    const r = hover.rect
    const left = Math.max(
      TOOLTIP_MARGIN_PX,
      Math.min(r.left + r.width / 2 - width / 2, window.innerWidth - width - TOOLTIP_MARGIN_PX),
    )
    let top = r.top - height - TOOLTIP_OFFSET_PX
    if (top < TOOLTIP_MARGIN_PX) top = r.bottom + TOOLTIP_OFFSET_PX // flip below if no room
    el.style.transform = `translate(${left}px, ${top}px)`
    el.style.visibility = 'visible'
  }, [hover])

  if (typeof document === 'undefined') return null

  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      className="pointer-events-none fixed left-0 top-0 z-9999 w-max max-w-[calc(100vw-16px)]"
      style={HIDDEN_STYLE}
    >
      <TipCard
        view={{
          title: formatDateKey(hover.date),
          rows: [
            {
              label: 'Sessions',
              value: String(hover.sessions),
              swatch: heatColor(hover.sessions),
            },
          ],
          footer: hover.sessions === 0 ? 'No activity this day' : undefined,
        }}
      />
    </div>,
    document.body,
  )
}

// ═════════════════════════════════════════════════════════════════════════════
// Grid
// ═════════════════════════════════════════════════════════════════════════════

interface HeatmapGridProps {
  weeks: HeatCell[][]
  marks: ReadonlyMap<number, string>
  label: string
  onCell: (e: ReactPointerEvent<HTMLDivElement>) => void
  onLeave: (e: ReactPointerEvent<HTMLDivElement>) => void
}

// Memoized: hovering a cell only re-renders the tooltip, never the ~370 cells.
const HeatmapGrid = memo(function HeatmapGrid({
  weeks,
  marks,
  label,
  onCell,
  onLeave,
}: HeatmapGridProps) {
  return (
    <div className="mx-auto shrink-0" style={GRID_VARS} role="img" aria-label={label}>
      {/* Month labels */}
      <div
        aria-hidden="true"
        className="flex"
        style={{ paddingLeft: `calc(${LABEL_COL_PX}px + var(--gap))` }}
      >
        {weeks.map((wk, i) => (
          <div
            key={`ml-${wk[0].date}`}
            className="shrink-0 whitespace-nowrap text-[0.6rem] leading-3.5 text-muted-foreground"
            style={{ width: 'var(--cell)', marginRight: 'var(--gap)' }}
          >
            {marks.get(i) ?? ''}
          </div>
        ))}
      </div>

      <div
        className="mt-1 flex"
        style={{ gap: 'var(--gap)' }}
        onPointerOver={onCell}
        onPointerDown={onCell}
        onPointerLeave={onLeave}
      >
        {/* Day labels */}
        <div
          aria-hidden="true"
          className="flex flex-col"
          style={{ gap: 'var(--gap)', width: LABEL_COL_PX }}
        >
          {DAY_LABELS.map((d, i) => (
            <div
              key={d}
              className="text-[0.6rem] text-muted-foreground"
              style={{ height: 'var(--cell)', lineHeight: 'var(--cell)' }}
            >
              {i % 2 === 1 ? d[0] : ''}
            </div>
          ))}
        </div>

        {/* Cells */}
        {weeks.map((wk) => (
          <div key={wk[0].date} className="flex flex-col" style={{ gap: 'var(--gap)' }}>
            {wk.map((day) =>
              day.future ? (
                // Keeps the column shape without showing days that have not happened yet.
                <div key={day.date} style={{ width: 'var(--cell)', height: 'var(--cell)' }} />
              ) : (
                <div
                  key={day.date}
                  data-date={day.date}
                  data-s={day.sessions}
                  className="cursor-default rounded-[2px] transition-shadow hover:ring-1 hover:ring-primary/60"
                  style={{
                    width: 'var(--cell)',
                    height: 'var(--cell)',
                    backgroundColor: heatColor(day.sessions),
                  }}
                />
              ),
            )}
          </div>
        ))}
      </div>
    </div>
  )
})

// ═════════════════════════════════════════════════════════════════════════════
// Legend & stats
// ═════════════════════════════════════════════════════════════════════════════

/** "Less ▢▢▢▢▢ More". The words hide below 20rem; on tiny cards it clips, never overflows. */
function HeatmapLegend() {
  return (
    <div className="flex min-w-0 shrink items-center gap-1 overflow-hidden text-[0.7rem] text-muted-foreground">
      <span className="hidden min-w-0 truncate @[20rem]:inline">Less</span>
      {HEAT_LEGEND.map((v) => (
        <div
          key={v}
          aria-hidden="true"
          className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
          style={{ backgroundColor: heatColor(v) }}
        />
      ))}
      <span className="hidden min-w-0 truncate @[20rem]:inline">More</span>
    </div>
  )
}

interface HeatmapStat {
  label: string
  /** Extra label text, shown only when there is room. */
  extra: string
  value: string
  unit?: string
}

/**
 * Summary: label and value share one line to keep the strip short. Stacked in a
 * 2×2 block beside the grid on very wide cards. The column count comes from
 * `className` (see HEAT_LAYOUT), because it depends on how many stats are shown.
 */
function HeatmapStats({ stats, className }: { stats: HeatmapStat[]; className: string }) {
  // A lone stat has the whole row, so it can always show its full label.
  const alwaysShowExtra = stats.length === 1

  return (
    <dl
      className={`grid shrink-0 gap-1 @[22rem]:gap-1.5 @[60rem]:h-full @[60rem]:w-48 @[60rem]:grid-cols-2 @[60rem]:grid-rows-2 ${className}`}
    >
      {stats.map((stat) => (
        <div
          key={stat.label}
          className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-secondary/40 px-2 leading-none @[60rem]:flex-col @[60rem]:justify-center @[60rem]:gap-1"
        >
          <dt className="min-w-0 truncate text-[0.625rem] text-muted-foreground @[26rem]:text-[0.6875rem]">
            {stat.label}
            <span className={alwaysShowExtra ? 'inline' : 'hidden @[32rem]:inline'}>
              {stat.extra}
            </span>
          </dt>
          <dd
            className="shrink-0 text-xs font-semibold tabular-nums text-foreground @[60rem]:text-lg"
            style={MONO_FONT}
          >
            {stat.value}
            {stat.unit && (
              <span className="ml-1 text-[0.6875rem] font-normal text-muted-foreground @[60rem]:text-xs">
                {stat.unit}
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}

// ═════════════════════════════════════════════════════════════════════════════
// Tab
// ═════════════════════════════════════════════════════════════════════════════

export function HeatmapTab({ bucket }: { bucket: Bucket }) {
  const tooltipsEnabled = useTooltipsEnabled()
  const { height } = CHART[bucket]
  const layout = HEAT_LAYOUT[bucket]
  const today = useToday()
  const sessionsByDate = useSessionsByDate()
  const scrollRef = useRef<HTMLDivElement>(null)
  const { hover, onCell, onLeave } = useHeatmapHover()

  useScrollToEndOnReveal(scrollRef)

  // Re-runs only when the underlying data (or the day) changes.
  const { weeks, marks, total, activeDays, streak, longest, best } = useMemo(
    () => buildHeatmap(sessionsByDate, today),
    [sessionsByDate, today],
  )

  // "Active days" stays first on purpose: it is the one stat kept on very small cards.
  const stats = useMemo<HeatmapStat[]>(
    () => [
      { label: 'Active', extra: ' days', value: String(activeDays) },
      { label: 'Streak', extra: ' now', value: String(streak), unit: 'd' },
      { label: 'Longest', extra: ' streak', value: String(longest), unit: 'd' },
      { label: 'Best', extra: ' day', value: String(best) },
    ],
    [activeDays, streak, longest, best],
  )
  const visibleStats = useMemo(() => stats.slice(0, layout.statCount), [stats, layout.statCount])

  const gridLabel = `${plural(total, 'session')} across ${plural(activeDays, 'active day')} in the past year`

  return (
    <TabBody
      height={height}
      description={`${plural(total, 'session')} in the past year`}
      aside={<HeatmapLegend />}
    >
      <div className="flex h-full min-w-0 flex-col gap-1.5 @[22rem]:gap-2 @[60rem]:flex-row @[60rem]:gap-3">
        <HeatmapStats stats={visibleStats} className={layout.stats} />

        {/* container-type lets the grid size its cells from THIS box's width (cqw). */}
        <div
          ref={scrollRef}
          className={`themed-scrollbar flex min-h-0 w-full min-w-0 flex-1 items-center overflow-x-auto overflow-y-hidden ${layout.cells}`}
          style={{ containerType: 'inline-size' }}
        >
          <HeatmapGrid
            weeks={weeks}
            marks={marks}
            label={gridLabel}
            onCell={onCell}
            onLeave={onLeave}
          />
        </div>
      </div>

      {hover && tooltipsEnabled && <HeatmapTooltip hover={hover} />}
    </TabBody>
  )
}
