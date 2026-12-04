import { useCallback, useMemo } from 'react'
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  buildHistoryData,
  CHART,
  COLOR_BORDER,
  COLOR_MUTED,
  COLOR_PRIMARY,
  HISTORY_DAYS,
  useSessionsByDate,
  useToday,
  type Bucket,
  type HistoryPoint,
  type TipView,
} from './analytics-logic'
import {
  ChartTip,
  LINE_CURSOR,
  renderActiveDot,
  renderDot,
  SeriesLegend,
  TabBody,
  TIP_WRAPPER,
  xAxisProps,
  yAxisProps,
} from './analytics-ui'

const HISTORY_LEGEND = [
  { label: 'Active day', short: 'Active', color: COLOR_PRIMARY, marker: 'dot' },
  { label: 'No sessions', short: 'None', color: COLOR_MUTED, marker: 'ring' },
] as const

export function HistoryTab({ bucket }: { bucket: Bucket }) {
  const c = CHART[bucket]
  const today = useToday()
  const sessionsByDate = useSessionsByDate()

  const data = useMemo(() => buildHistoryData(sessionsByDate, today), [sessionsByDate, today])
  const avg = useMemo(() => data.reduce((sum, d) => sum + d.sessions, 0) / data.length, [data])

  const renderTip = useCallback(
    (d: HistoryPoint): TipView => {
      // Rounded first, so "0.0" never shows up as "above" or "below".
      const diff = Math.round((d.sessions - avg) * 10) / 10
      const footer =
        diff === 0
          ? 'Right at your average'
          : `${Math.abs(diff).toFixed(1)} ${diff > 0 ? 'above' : 'below'} your average`
      return {
        title: d.label,
        rows: [{ label: 'Sessions', value: String(d.sessions), swatch: COLOR_PRIMARY }],
        footer,
      }
    },
    [avg],
  )

  return (
    <TabBody
      height={c.height}
      description={`Last ${HISTORY_DAYS} days · avg ${avg.toFixed(1)}/day`}
      aside={<SeriesLegend items={HISTORY_LEGEND} />}
      label={`Daily sessions over the last ${HISTORY_DAYS} days, averaging ${avg.toFixed(1)} per day`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 5, right: 5, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={COLOR_BORDER} />
          <XAxis dataKey="date" {...xAxisProps(c.tick)} interval={c.historyInterval} />
          <YAxis {...yAxisProps(c.tick, true)} />
          <Tooltip
            wrapperStyle={TIP_WRAPPER}
            cursor={LINE_CURSOR}
            content={<ChartTip render={renderTip} />}
          />
          <ReferenceLine y={avg} stroke={COLOR_MUTED} strokeDasharray="3 3" />
          <Line
            type="monotone"
            dataKey="sessions"
            stroke={COLOR_PRIMARY}
            strokeWidth={2}
            dot={renderDot}
            activeDot={renderActiveDot}
          />
        </LineChart>
      </ResponsiveContainer>
    </TabBody>
  )
}
