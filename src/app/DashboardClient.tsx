'use client'

import { useSyncExternalStore } from 'react'
import App from '@/app/App'

// Server snapshot = false, client snapshot = true ⇒ renders nothing during SSR
// and the first hydration pass, then mounts the app. Same effect as the old
// `useState(false)` + `useEffect` gate, but lint-clean and hydration-safe.
const subscribe = () => () => {}

export default function DashboardClient() {
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  )
  if (!mounted) return null
  return <App />
}
