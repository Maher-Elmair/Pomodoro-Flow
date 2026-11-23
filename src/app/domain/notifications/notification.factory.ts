import type { NotificationItem, NotificationType } from './notification.types'

function id(): string {
  return crypto.randomUUID()
}

export function makeNotification(
  type: NotificationType,
  title: string,
  message: string,
): NotificationItem {
  return { id: id(), type, title, message, timestamp: new Date().toISOString(), read: false }
}

export function sessionCompleteNotif(activeTaskTitle: string | null): NotificationItem {
  return makeNotification(
    'session_complete',
    'Session Complete',
    activeTaskTitle ? `Completed session on "${activeTaskTitle}"` : 'Focus session complete!',
  )
}

export function breakCompleteNotif(): NotificationItem {
  return makeNotification('break_complete', 'Break Over', 'Ready to start your next focus session?')
}

import { MAX_NOTIFICATIONS } from '../../../limits'

export function pushNotification(
  list: NotificationItem[],
  item: NotificationItem,
  max = MAX_NOTIFICATIONS,
): NotificationItem[] {
  return [item, ...list].slice(0, max)
}
