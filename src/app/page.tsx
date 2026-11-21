import type { Metadata } from 'next'
import DashboardClient from './DashboardClient'

export const metadata: Metadata = {
  title: 'Focus',
  description: 'Pomodoro & focus dashboard.',
}

export default function Page() {
  return <DashboardClient />
}
