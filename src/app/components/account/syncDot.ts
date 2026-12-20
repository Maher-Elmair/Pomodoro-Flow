/**
 * One mapping from sync state to the colour of the status dot, shared by the avatar button
 * in the header and the Account panel so the two never disagree.
 */

export type SyncTone = 'neutral' | 'success' | 'info' | 'warning' | 'danger'

export const SYNC_DOT_COLORS: Record<SyncTone, string> = {
  neutral: 'bg-muted-foreground/50',
  success: 'bg-emerald-500',
  info: 'bg-blue-500',
  warning: 'bg-amber-500',
  danger: 'bg-red-500',
}

export function getSyncTone(status: string, pending: number): SyncTone {
  switch (status) {
    case 'syncing':
      return 'info'
    case 'error':
      return 'danger'
    case 'offline':
    case 'pending':
      return 'warning'
    case 'synced':
      // Never show "synced" while operations are still queued.
      return pending > 0 ? 'warning' : 'success'
    default:
      return 'neutral'
  }
}

/** Class names for the dot itself (colour plus the pulse while syncing). */
export function syncDotClass(status: string, pending: number): string {
  const tone = getSyncTone(status, pending)
  return `${SYNC_DOT_COLORS[tone]}${tone === 'info' ? ' animate-pulse' : ''}`
}
