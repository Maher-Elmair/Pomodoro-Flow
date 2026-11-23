import { useEffect, useState } from 'react'
import { dateKey } from '../domain/stats/stats.rules'

/** Re-renders after midnight so derived streak / today stats roll over. */
export function useCalendarDate(): string {
  const [date, setDate] = useState(() => dateKey())

  useEffect(() => {
    const tick = () => {
      const next = dateKey()
      setDate((prev) => (prev === next ? prev : next))
    }
    const id = setInterval(tick, 30_000)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('focus', tick)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('focus', tick)
    }
  }, [])

  return date
}
