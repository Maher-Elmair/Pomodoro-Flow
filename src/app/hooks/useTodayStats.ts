import { useMemo } from 'react'
import { useStore } from '../stores/useStore'
import { todayStats } from '../domain/stats/stats.rules'
import { useCalendarDate } from './useCalendarDate'

export function useTodayStats() {
  const today = useCalendarDate()
  const dailyHistory = useStore((s) => s.dailyHistory)
  const dailyGoal = useStore((s) => s.dailyGoal)
  return useMemo(() => {
    void today // recompute when the calendar day rolls over
    return todayStats(dailyHistory, dailyGoal)
  }, [dailyHistory, dailyGoal, today])
}
