// ─────────────────────────────────────────────────────────────────────────────
// Task pull/merge rules (pure).
//
// `pullTasks` returns every task on the server. A task that exists locally but
// not on the server is ambiguous:
//   • it was created on this device while offline (must be pushed), or
//   • it was deleted on another device while this one was offline (must be
//     dropped locally, not resurrected).
// `syncedIds` — ids known to have been on the server after the previous
// successful pull/push — resolves that ambiguity without a schema change.
// Kept free of Supabase/store imports so the behaviour is unit-testable.
// ─────────────────────────────────────────────────────────────────────────────

import type { Task } from '@/app/domain/tasks/task.types'

export type SyncTask = Task & { updatedAt?: string }

export interface LocalTaskCreate {
  task: SyncTask
  position: number
}

export interface TaskMergePlan {
  /** Final local list: server rows (LWW against local) + new local rows. */
  tasks: SyncTask[]
  /** Local rows dropped because the server no longer has a previously synced id. */
  remoteDeletedIds: string[]
  /** Local-only rows the caller must enqueue as `create` (never synced before). */
  toCreate: LocalTaskCreate[]
  /**
   * Rows that exist on both sides where the local copy is strictly newer and nothing is
   * queued for them: an edit made while signed out (or with sync off) that never reached
   * the server. The caller must enqueue them as full-row `update`s.
   */
  toUpdate: LocalTaskCreate[]
}

/** Task ids that still have an unsent change in the sync queue. */
export interface PendingTaskOps {
  /** Rows with a queued delete: the server copy must not come back locally. */
  deletedIds: ReadonlySet<string>
  /** Rows with a queued create/update: that op already carries the local change. */
  changedIds: ReadonlySet<string>
  /**
   * Server rows that failed schema validation. They are present remotely, so a local copy
   * must be kept untouched: it is neither a remote deletion nor a never-synced create.
   */
  rejectedIds?: ReadonlySet<string>
}

const NO_REJECTED: ReadonlySet<string> = new Set()
const NO_PENDING: PendingTaskOps = { deletedIds: new Set(), changedIds: new Set() }

/** Parse an ISO timestamp to epoch ms, or null when missing/invalid. */
function timeOf(value: string | undefined | null): number | null {
  if (!value) return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

export function mergePulledTasks(
  serverTasks: SyncTask[],
  localTasks: SyncTask[],
  syncedIds: ReadonlySet<string>,
  pending: PendingTaskOps = NO_PENDING,
): TaskMergePlan {
  // A delete still waiting in the queue is newer than anything the server holds:
  // the row must not reappear locally for the moment before the delete is sent.
  serverTasks = serverTasks.filter((t) => !pending.deletedIds.has(t.id))
  const serverById = new Map(serverTasks.map((t) => [t.id, t]))

  // Absent locally? no. Present locally, absent on the server, and known to
  // have been synced before ⇒ another device deleted it.
  const rejected = pending.rejectedIds ?? NO_REJECTED
  const remoteDeletedIds = localTasks
    .filter((t) => !serverById.has(t.id) && !rejected.has(t.id) && syncedIds.has(t.id))
    .map((t) => t.id)
  const removed = new Set(remoteDeletedIds)

  const byId = new Map<string, SyncTask>()
  localTasks.forEach((t) => {
    if (!removed.has(t.id)) byId.set(t.id, t)
  })

  // Never-synced local rows are new (authored offline or before sync started).
  // Never treat a remote deletion as a create.
  const toCreate: LocalTaskCreate[] = []
  localTasks.forEach((t, position) => {
    if (removed.has(t.id) || serverById.has(t.id) || rejected.has(t.id)) return
    toCreate.push({ task: t, position })
  })

  const toUpdate: LocalTaskCreate[] = []
  // Apply server rows with LWW on parsed timestamps. String comparison breaks
  // across timestamp formats (`+00:00` vs `Z`, differing fractional digits);
  // an unparseable local timestamp must never silently beat the server.
  serverTasks.forEach((srv) => {
    const loc = byId.get(srv.id)
    if (!loc) {
      byId.set(srv.id, srv)
      return
    }
    const locMs = timeOf(loc.updatedAt ?? loc.createdAt)
    const srvMs = timeOf(srv.updatedAt)
    // Server wins on ties and whenever the local timestamp is missing/invalid.
    if (locMs === null || (srvMs !== null && srvMs >= locMs)) {
      byId.set(srv.id, srv)
    } else if (srvMs !== null && locMs > srvMs && !pending.changedIds.has(loc.id)) {
      // Local wins, and no queued op carries the change (it was made while signed out
      // or with sync off): hand it to the caller to push.
      toUpdate.push({ task: loc, position: localTasks.indexOf(loc) })
    } // else local wins; the queued update will push it.
  })

  return { tasks: [...byId.values()], remoteDeletedIds, toCreate, toUpdate }
}
