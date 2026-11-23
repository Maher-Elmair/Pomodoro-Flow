import type { NotificationItem } from './notification.types'
import { MAX_NOTIFICATIONS } from '../../../limits'

/** Minimal shape of a queued notification mutation (see syncQueue.SyncOp). */
export interface PendingNotifOp {
  entity: string
  type: 'create' | 'update' | 'delete'
  entityId: string
  payload?: unknown
}

/**
 * Build the notification list every device shows for one account.
 *
 * The server is the source of truth, so two devices that pulled the same rows
 * show the same list. Local state only contributes what the server cannot know
 * yet: notifications still waiting to be pushed (pending create), dismissals
 * still waiting to be pushed (pending delete) and "mark as read" still waiting
 * to be pushed. Anything else that exists only locally was deleted/cleared on
 * another device and must not come back.
 *
 * Newest first, capped at MAX_NOTIFICATIONS.
 */
export function reconcileNotifications(
  remote: NotificationItem[],
  local: NotificationItem[],
  pending: PendingNotifOp[],
  max = MAX_NOTIFICATIONS,
): NotificationItem[] {
  const ops = pending.filter((o) => o.entity === 'notification')
  const pendingCreate = new Set(ops.filter((o) => o.type === 'create').map((o) => o.entityId))
  const pendingDelete = new Set(ops.filter((o) => o.type === 'delete').map((o) => o.entityId))
  const pendingRead = new Set(
    ops
      .filter((o) => o.type === 'update' && (o.payload as { read?: boolean } | undefined)?.read)
      .map((o) => o.entityId),
  )

  const byId = new Map<string, NotificationItem>()
  for (const n of remote) {
    if (pendingDelete.has(n.id)) continue
    byId.set(n.id, pendingRead.has(n.id) ? { ...n, read: true } : n)
  }
  for (const n of local) {
    if (byId.has(n.id) || pendingDelete.has(n.id)) continue
    if (pendingCreate.has(n.id)) byId.set(n.id, n)
  }
  return capNotifications([...byId.values()], max)
}

export function capNotifications(list: NotificationItem[], max = MAX_NOTIFICATIONS) {
  return [...list].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).slice(0, max)
}
