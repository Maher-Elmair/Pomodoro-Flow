// One-time normalization so legacy local ids (notif-*, etc.) can sync to UUID columns.
import { useStore } from '@/app/stores/useStore'
import { isUuid, newUuid } from './tasksSync'
import { readQueue, writeQueue, type SyncOp } from './syncQueue'

/**
 * Remap notification ids in the store and pending queue ops (legacy `notif-<ts>`).
 * Called at the start of each sync pass alongside `normalizeLocalTaskIds`.
 */
export function normalizeLocalNotificationIds(userId: string): void {
  const state = useStore.getState()
  const idMap = new Map<string, string>()

  const notifications = state.notifications.map((n) => {
    if (isUuid(n.id)) return n
    const next = newUuid()
    idMap.set(n.id, next)
    return { ...n, id: next }
  })

  if (idMap.size > 0) {
    useStore.setState({ notifications })
  }

  const ops = readQueue(userId)
  if (ops.length === 0) return

  let changed = false
  const nextOps: SyncOp[] = []

  for (const o of ops) {
    if (o.entity !== 'notification') {
      nextOps.push(o)
      continue
    }
    const mapped = idMap.get(o.entityId)
    if (mapped) {
      nextOps.push({ ...o, entityId: mapped })
      changed = true
      continue
    }
    if (!isUuid(o.entityId)) {
      // Poisoned queue entry with no local row — drop so flush cannot 22P02 forever.
      changed = true
      continue
    }
    nextOps.push(o)
  }

  if (changed) writeQueue(userId, nextOps)
}
