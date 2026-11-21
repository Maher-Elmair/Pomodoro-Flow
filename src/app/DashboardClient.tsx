'use client'

import { useSyncExternalStore } from 'react'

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
  // PHASE 7: replace this line with <App />  (import App from '@/app/App')
  return <div className="min-h-screen bg-background text-foreground" />
}