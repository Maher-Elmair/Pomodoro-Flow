import { useMemo } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useStore } from '../../stores/useStore'
import {
  buildWeekData,
  CHART,
  COLOR_BORDER,
  COLOR_PRIMARY,
  COLOR_SECONDARY,
  DAYS_IN_WEEK,
  plural,
  useSessionsByDate,
  useToday,
  type Bucket,
  type TipView,
  type WeekPoint,
} from './analytics-logic'
import {
  BAR_CURSOR,
  ChartTip,
  SeriesLegend,
  TabBody,
  TIP_WRAPPER,
  xAxisProps,
  yAxisProps,
} from './analytics-ui'

const WEEKLY_LEGEND = [
  { label: 'Goal', color: COLOR_SECONDARY },
  { label: 'Sessions', color: COLOR_PRIMARY },
] as const

function renderWeekTip(d: WeekPoint): TipView {
  const pct = d.goal > 0 ? Math.floor((d.sessions / d.goal) * 100) : 0
  let footer: string | undefined
  if (d.goal > 0) {
    footer =
      d.sessions >= d.goal ? 'Goal reached' : `${d.goal - d.sessions} to go · ${pct}% of goal`
  }
  return {
    title: d.label,
    rows: [
      { label: 'Sessions', value: String(d.sessions), swatch: COLOR_PRIMARY },
      { label: 'Daily goal', value: String(d.goal), swatch: COLOR_SECONDARY },
    ],
    footer,
  }
}

export function WeeklyTab({ bucket }: { bucket: Bucket }) {
  const c = CHART[bucket]
  const today = useToday()
  const sessionsByDate = useSessionsByDate()
  const dailyGoal = useStore((s) => s.settings.dailyGoal)

  const data = useMemo(
    () => buildWeekData(sessionsByDate, today, dailyGoal),
    [sessionsByDate, today, dailyGoal],
  )
  const total = useMemo(() => data.reduce((sum, d) => sum + d.sessions, 0), [data])

  return (
    <TabBody
      height={c.height}
      description="Daily sessions vs. your goal"
      aside={<SeriesLegend items={WEEKLY_LEGEND} />}
      label={`${plural(total, 'session')} in the last ${DAYS_IN_WEEK} days`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} barSize={c.bar} margin={{ top: 0, right: 0, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={COLOR_BORDER} />
          <XAxis dataKey="day" {...xAxisProps(c.tick)} />
          <YAxis {...yAxisProps(c.tick, true)} />
          <Tooltip
            wrapperStyle={TIP_WRAPPER}
            cursor={BAR_CURSOR}
            content={<ChartTip render={renderWeekTip} />}
          />
          <Bar dataKey="goal" fill={COLOR_SECONDARY} radius={[3, 3, 0, 0]} name="goal" />
          <Bar dataKey="sessions" fill={COLOR_PRIMARY} radius={[3, 3, 0, 0]} name="sessions" />
        </BarChart>
      </ResponsiveContainer>
    </TabBody>
  )
}
