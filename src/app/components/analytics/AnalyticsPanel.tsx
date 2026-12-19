'use client'

import { Activity } from 'lucide-react'
import { playUiSound } from '../../lib/sounds'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs'
import { TAB_PADDING, TAB_TRIGGER_CLASS, TABS, useBucket } from './analytics-logic'
import { HeatmapTab } from './heatmap/HeatmapTab'
import { WeeklyTab } from './WeeklyTab'
import { MonthlyTab } from './MonthlyTab'
import { HistoryTab } from './HistoryTab'

const handleTabChange = () => playUiSound('tabSwitch')

export function AnalyticsPanel() {
  const [rootRef, bucket] = useBucket<HTMLDivElement>()

  return (
    // @container: the header and the tab bodies adapt to the card's own width.
    <div ref={rootRef} className="@container min-w-0 max-w-full">
      <Tabs defaultValue="weekly" className="gap-4" onValueChange={handleTabChange}>
        {/* Title + tabs share one row on wide cards and wrap to two rows on narrow ones. */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10">
              <Activity className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            </div>
            <h3 className="min-w-0 truncate text-[0.9375rem] font-semibold text-foreground">
              Analytics
            </h3>
          </div>

          {/* Four equal tabs: full width on narrow cards, compact on the title row
              when there is room. */}
          <TabsList className="grid h-8 w-full grid-cols-4 bg-secondary @[26rem]:w-auto @[26rem]:shrink-0">
            {TABS.map((tab) => (
              <TabsTrigger
                key={tab}
                value={tab}
                className={`${TAB_TRIGGER_CLASS} ${TAB_PADDING[bucket]}`}
              >
                <span className="min-w-0 truncate">{tab}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <TabsContent value="weekly" className="mt-0 min-w-0">
          <WeeklyTab bucket={bucket} />
        </TabsContent>

        <TabsContent value="monthly" className="mt-0 min-w-0">
          <MonthlyTab bucket={bucket} />
        </TabsContent>

        {/* Stays mounted while hidden so the heatmap data is ready when the tab opens. */}
        <TabsContent
          value="heatmap"
          forceMount
          className="mt-0 min-w-0 data-[state=inactive]:hidden"
        >
          <HeatmapTab bucket={bucket} />
        </TabsContent>

        <TabsContent value="history" className="mt-0 min-w-0">
          <HistoryTab bucket={bucket} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
