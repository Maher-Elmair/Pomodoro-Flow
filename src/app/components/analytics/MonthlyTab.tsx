import { useMemo } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useStore } from '../../stores/useStore'
import {
  buildMonthlyData,
  CHART,
  COLOR_BORDER,
  COLOR_MUTED,
  COLOR_PRIMARY,
  MONTHLY_WEEKS,
  useSessionsByDate,
  useToday,
  type Bucket,
  type MonthPoint,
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

const AREA_GRADIENT_ID = 'analytics-area-gradient'

const MONTHLY_LEGEND = [
  { label: 'Active week', short: 'Active', color: COLOR_PRIMARY, marker: 'dot' },
  { label: 'No sessions', short: 'None', color: COLOR_MUTED, marker: 'ring' },
] as const

const renderMonthTip = (d: MonthPoint): TipView => ({
  title: d.week,
  subtitle: d.range,
  rows: [
    { label: 'Focus hours', value: `${d.hours}h`, swatch: COLOR_PRIMARY },
    { label: 'Sessions', value: String(d.sessions) },
  ],
})

export function MonthlyTab({ bucket }: { bucket: Bucket }) {
  const c = CHART[bucket]
  const today = useToday()
  const sessionsByDate = useSessionsByDate()
  const pomodoroDuration = useStore((s) => s.settings.pomodoroDuration)

  const data = useMemo(
    () => buildMonthlyData(sessionsByDate, today, pomodoroDuration),
    [sessionsByDate, today, pomodoroDuration],
  )
  const totalHours = useMemo(
    () => parseFloat(data.reduce((sum, d) => sum + d.hours, 0).toFixed(1)),
    [data],
  )

  return (
    <TabBody
      height={c.height}
      description={`Focus hours · last ${MONTHLY_WEEKS} weeks`}
      aside={<SeriesLegend items={MONTHLY_LEGEND} />}
      label={`${totalHours} focus hours in the last ${MONTHLY_WEEKS} weeks`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 5, right: 4, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={AREA_GRADIENT_ID} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={COLOR_PRIMARY} stopOpacity={0.25} />
              <stop offset="95%" stopColor={COLOR_PRIMARY} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke={COLOR_BORDER} />
          <XAxis dataKey="week" {...xAxisProps(c.tick)} interval={c.monthInterval} />
          <YAxis {...yAxisProps(c.tick)} />
          <Tooltip
            wrapperStyle={TIP_WRAPPER}
            cursor={LINE_CURSOR}
            content={<ChartTip render={renderMonthTip} />}
          />
          <Area
            type="monotone"
            dataKey="hours"
            stroke={COLOR_PRIMARY}
            strokeWidth={2}
            fill={`url(#${AREA_GRADIENT_ID})`}
            dot={renderDot}
            activeDot={renderActiveDot}
          />
        </AreaChart>
      </ResponsiveContainer>
    </TabBody>
  )
}
