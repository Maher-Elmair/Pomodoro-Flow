import { useMemo } from 'react'
import { useStore } from '../stores/useStore'
import { computeStreak } from '../domain/stats/stats.rules'
import { useCalendarDate } from './useCalendarDate'

export function useStreak(): number {
  const today = useCalendarDate()
  const dailyHistory = useStore((s) => s.dailyHistory)
  return useMemo(() => {
    void today // recompute when the calendar day rolls over
    return computeStreak(dailyHistory, 0)
  }, [dailyHistory, today])
}
