import { useEffect, useState } from 'react'
import {
  getSupabaseHealth,
  startHealthMonitor,
  subscribeSupabaseHealth,
  type SupabaseHealth,
} from '../lib/cloud/supabaseHealth'

export type { SupabaseHealth }

export function useSupabaseHealth(): SupabaseHealth {
  const [health, setHealth] = useState<SupabaseHealth>(() => getSupabaseHealth())
  useEffect(() => {
    startHealthMonitor()
    return subscribeSupabaseHealth(setHealth)
  }, [])
  return health
}
