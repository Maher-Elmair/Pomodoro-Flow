// ─────────────────────────────────────────────────────────────────────────────
// Backup service — bridges the pure backup domain with the Zustand store and
// the browser (download / file read). No UI concerns live here.
// ─────────────────────────────────────────────────────────────────────────────

import { useRootStore } from '../stores/rootStore'
import {
  BACKUP_APP_ID,
  BACKUP_VERSION,
  backupFileSchema,
  type BackupFile,
} from '../domain/backup/backup.schema'
import { mergeById, mergeDaily, type ImportMode } from '../domain/backup/backup.rules'
import { enqueueOp } from '../lib/cloud/sync'
import { importStableUuid } from '../lib/cloud/importStableUuid'
import { isUuid } from '../lib/cloud/tasksSync'

function normalizeImportId(
  kind: 'task' | 'notification',
  id: string,
  map: Map<string, string>,
): string {
  if (isUuid(id)) return id
  const cached = map.get(id)
  if (cached) return cached
  const next = importStableUuid(kind, id)
  map.set(id, next)
  return next
}

export function buildBackup(): BackupFile {
  const s = useRootStore.getState()
  return backupFileSchema.parse({
    exportVersion: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    app: BACKUP_APP_ID,
    data: {
      tasks: s.tasks,
      dailyHistory: s.dailyHistory,
      sessions: s.sessionHistory,
      settings: s.settings,
      goals: { daily: s.dailyGoal, weekly: s.weeklyGoal, monthly: s.monthlyGoal },
      achievements: s.notifications,
    },
  })
}

export function downloadBackup(): void {
  const file = buildBackup()
  const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `focusflow-backup-${new Date().toISOString().slice(0, 10)}.json`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

const MAX_BACKUP_FILE_BYTES = 10 * 1024 * 1024 // 10 MB

/** Parse + validate a user-picked file. Throws a readable error when invalid. */
export async function readBackupFile(file: File): Promise<BackupFile> {
  if (file.size > MAX_BACKUP_FILE_BYTES) {
    throw new Error(
      `Backup file too large (max ${Math.round(MAX_BACKUP_FILE_BYTES / 1024 / 1024)} MB).`,
    )
  }
  const text = await file.text()
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('This file is not valid JSON.')
  }
  const parsed = backupFileSchema.safeParse(json)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    if (issue?.message) throw new Error(issue.message)
    throw new Error('This file is not a valid FocusFlow backup.')
  }
  return parsed.data
}

/**
 * Apply a validated backup to the store. Merge keeps existing rows.
 * Replace overwrites tasks/notifications everywhere (local + cloud). Session
 * history is protected by default: it is only cleared from the cloud when the
 * user explicitly opts in via `clearSessions`; otherwise sessions are merged.
 */
export function applyBackup(
  file: BackupFile,
  mode: ImportMode,
  opts: { clearSessions?: boolean } = {},
): void {
  const s = useRootStore.getState()
  const d = file.data
  const replaceSessions = mode === 'replace' && opts.clearSessions === true

  const tasks = mode === 'replace' ? d.tasks : mergeById(s.tasks, d.tasks)
  const sessionHistory = replaceSessions ? d.sessions : mergeById(s.sessionHistory, d.sessions)
  const dailyHistory =
    mode === 'replace' ? d.dailyHistory : mergeDaily(s.dailyHistory, d.dailyHistory)
  const notifications =
    mode === 'replace' ? d.achievements : mergeById(s.notifications, d.achievements)

  const taskIdMap = new Map<string, string>()
  const notifIdMap = new Map<string, string>()

  const normalizedTasks = (tasks as typeof s.tasks).map((t, i) => ({
    ...t,
    id: normalizeImportId('task', t.id, taskIdMap),
    position: i,
  }))
  const normalizedNotifications = (notifications as typeof s.notifications).map((n) => ({
    ...n,
    id: normalizeImportId('notification', n.id, notifIdMap),
  }))
  const mapTaskId = (id: string) => normalizeImportId('task', id, taskIdMap)

  if (mode === 'replace') {
    const keep = (list: { id: string }[]) => new Set(list.map((x) => mapTaskId(x.id)))
    const taskIds = keep(d.tasks)
    const notifIds = new Set(
      (d.achievements ?? []).map((x) => normalizeImportId('notification', x.id, notifIdMap)),
    )
    s.tasks.filter((t) => !taskIds.has(t.id)).forEach((t) => enqueueOp('task', 'delete', t.id, {}))
    ;(s.notifications ?? [])
      .filter((n) => !notifIds.has(n.id))
      .forEach((n) => enqueueOp('notification', 'delete', n.id, {}))
    if (replaceSessions) {
      const sessionIds = new Set((d.sessions ?? []).map((x) => x.id))
      s.sessionHistory
        .filter((x) => !sessionIds.has(x.id))
        .forEach((x) => enqueueOp('session', 'delete', x.id, {}))
    }
  }

  useRootStore.setState({
    tasks: normalizedTasks as typeof s.tasks,
    sessionHistory: sessionHistory as typeof s.sessionHistory,
    dailyHistory: dailyHistory as typeof s.dailyHistory,
    notifications: normalizedNotifications as typeof s.notifications,
    totalSessions: Math.max(s.totalSessions, (sessionHistory as typeof s.sessionHistory).length),
  })

  // Push imported/merged tasks to the cloud so they appear on other devices.
  // After replacing, enqueue creates in the backup order so a delete cannot
  // race a create. In merge mode, enqueue creates for tasks not already present
  // locally in the snapshot we had before applying? We replaced the store above;
  // easier: enqueue for every task in normalizedTasks that was just imported
  // (by id) — enqueueOp coalesces but create is idempotent via upsert.
  const prevTaskIds = new Set(s.tasks.map((t) => t.id))
  // const nowState = useRootStore.getState()
  // const nowIds = new Set(nowState.tasks.map((t) => t.id))
  // For replace, enqueue all incoming tasks as creates (delete+create order
  // is guaranteed by iterating deletes first, then enqueuing creates).
  if (mode === 'replace') {
    normalizedTasks.forEach((t, i) => {
      enqueueOp('task', 'create', t.id, {
        ...t,
        position: i,
        updatedAt: t.updatedAt ?? t.createdAt,
      })
    })
  } else {
    normalizedTasks
      .filter((t) => !prevTaskIds.has(t.id))
      .forEach((t, i) => {
        enqueueOp('task', 'create', t.id, {
          ...t,
          position: i,
          updatedAt: t.updatedAt ?? t.createdAt,
        })
      })
    // Also ensure tasks that exist but were updated via merge are pushed
    normalizedTasks
      .filter((t) => prevTaskIds.has(t.id))
      .forEach((t, i) => {
        enqueueOp('task', 'update', t.id, { ...t, position: i })
      })
  }

  if (Object.keys(d.settings).length > 0) {
    s.updateSettings(d.settings)
  }
  if (d.goals.daily || d.goals.weekly || d.goals.monthly) {
    s.updateGoals(d.goals)
  }
}
