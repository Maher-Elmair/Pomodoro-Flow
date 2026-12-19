// ─────────────────────────────────────────────────────────────────────────────
// Offline-First Sync Engine — Phase 2 (Tasks proof-of-concept).
//
// Responsibilities
//  • Track online/offline + sync status with a tiny pub/sub.
//  • On sign-in:  pull tasks from Supabase, LWW-merge into local store,
//                 then flush any queued local mutations.
//  • On sign-out: stop listeners and clear status.
//  • Listen to `online` / `visibilitychange` to retry the queue.
//
// Public API is kept stable for existing UI imports (status hooks, account
// panel toggle, migration dialog). Guest import is wired via
// `MigrationDialog` → `setMigrationHandler` → `prepareLocalScopeForUser`.
// ─────────────────────────────────────────────────────────────────────────────

import { useStore } from '@/app/stores/useStore'
import { isUuid, newUuid, pullTasks, pushTaskOp } from './tasksSync'
import { mergePulledTasks, type SyncTask } from './taskMerge.rules'
import { addSyncedTaskId, readSyncedTaskIds, writeSyncedTaskIds } from './syncedTaskIds'
import { pushSessionOp, pushCycleOp } from './sessionsSync'
import { pushNotificationOp, pullNotifications } from './notificationsSync'
import { pushSettingsOp, pushProfileOp, pullSettings } from './settingsSync'
import {
  bindQuotesSync,
  pushQuoteFlagOp,
  pushQuoteOp,
  pushQuoteSettingsOp,
  syncQuotesFromCloud,
  unbindQuotesSync,
} from './quotesSync'
import { addSyncedQuoteId } from './syncedQuoteIds'
import { hasPendingSettingsWrite, settingsPatchFromRemote } from './settingsApply'
import { remoteSettingsWin } from './settingsLww'
import { dateKey } from '../../domain/stats/stats.rules'
import { pullStats } from './statsSync'
import { reconcileNotifications } from '@/app/domain/notifications/notification.rules'
import { reconcileDaily } from '@/app/domain/stats/dailyReconcile.rules'
import { isValidUserId } from './schemas'
import { dedupeHistory, todayIso } from '@/app/domain/stats/stats.rules'
import { durationsFor } from '@/app/domain/pomodoro/timer.rules'

import { startRealtime, stopRealtime, markLocalEcho, markTimerSnapshotSeen } from './realtime'
import { getDeviceId } from '../deviceId'
import { startHealthMonitor, getSupabaseHealth, subscribeSupabaseHealth } from './supabaseHealth'
import { getLastUserId, prepareLocalScopeForUser, rememberUserId } from './accountScope'
import { decideQueueOwner } from './accountScope.rules'
import { normalizeLocalNotificationIds } from './normalizeLocalIds'
import { computeSyncStatusAfterFlush } from './syncStatus.rules'

import {
  clearRetryBackoff,
  deferOp,
  enqueue,
  isForeignKeyError,
  isSchemaError,
  markOpError,
  queueSize,
  readQueue,
  removeOp,
  sortOpsForFlush,
  type SyncEntity,
  type SyncOp,
  type SyncOpType,
} from './syncQueue'

// ── Public types (kept stable) ──────────────────────────────────────────────

export type SyncStatus =
  'idle' | 'syncing' | 'synced' | 'pending' | 'error' | 'offline' | 'disabled'

// Kept exported for existing UI imports; the implementation lives in
// `accountScope.ts` so the auth-transition rules stay free of sync internals.
export { setMigrationHandler, setPendingSignOutChoice } from './accountScope'
export type { SignOutChoice } from './accountScope'
export type { MigrationChoice, MigrationPreview, MigrationSnapshotInfo } from './accountScope'

export interface SyncStateSnapshot {
  status: SyncStatus
  lastSyncedAt: number | null
  pending: number
}

type StatusListener = (snapshot: SyncStateSnapshot) => void

// ── Internal state ──────────────────────────────────────────────────────────

const ENABLED_KEY = 'focusflow:cloudSyncEnabled'

let current: SyncStateSnapshot = {
  status: 'disabled',
  lastSyncedAt: null,
  pending: 0,
}
const listeners = new Set<StatusListener>()

let activeUserId: string | null = null
let preparingFor: string | null = null
let flushing = false
let onlineHandler: (() => void) | null = null
let visibilityHandler: (() => void) | null = null
let unsubHealth: (() => void) | null = null

let enabled = readEnabledFlag()
// Monotonic token: identifies the current start pass so a superseded pass
// (re-login, sign-out mid-pull) can bail out instead of writing stale state.
let startGeneration = 0

function readEnabledFlag(): boolean {
  if (typeof window === 'undefined') return true
  const v = window.localStorage.getItem(ENABLED_KEY)
  return v === null ? true : v === '1'
}

function writeEnabledFlag(v: boolean) {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(ENABLED_KEY, v ? '1' : '0')
}

function setState(patch: Partial<SyncStateSnapshot>) {
  const next = { ...current, ...patch }
  const changed =
    next.status !== current.status ||
    next.lastSyncedAt !== current.lastSyncedAt ||
    next.pending !== current.pending
  current = next
  if (!changed) return
  listeners.forEach((l) => {
    try {
      l(current)
    } catch {
      /* ignore */
    }
  })
}

function refreshPending() {
  if (!activeUserId) return setState({ pending: 0 })
  setState({ pending: queueSize(activeUserId) })
}

// ── Public status API ───────────────────────────────────────────────────────

export function getSyncStatus(): SyncStateSnapshot {
  return current
}

export function subscribeSyncStatus(listener: StatusListener): () => void {
  listeners.add(listener)
  listener(current)
  return () => {
    listeners.delete(listener)
  }
}

export function isCloudSyncEnabled(): boolean {
  return enabled
}

export async function setCloudSyncEnabled(value: boolean, userId?: string | null): Promise<void> {
  enabled = value
  writeEnabledFlag(value)
  if (!value) {
    await stopSync()
    setState({ status: 'disabled' })
    return
  }
  if (userId) await startSync(userId)
}

// Migration handler registration lives in accountScope.ts and is re-exported
// above; it is awaited by startSync before any pull/upload happens.

// ── Mutation enqueue (called from store actions) ────────────────────────────

function queueOwner(): string | null {
  const owner = decideQueueOwner({
    activeUserId,
    syncEnabled: enabled,
    signInPending: preparingFor !== null,
    deviceOwnerId: getLastUserId(),
  })
  return owner && isValidUserId(owner) ? owner : null
}

export function enqueueOp(
  entity: SyncEntity,
  type: SyncOpType,
  entityId: string,
  payload: unknown,
): void {
  if (!enabled) return
  const userId = queueOwner()
  if (!userId) return
  enqueue(userId, {
    entity,
    type,
    entityId,
    payload: payload ?? {},
    clientUpdatedAt: new Date().toISOString(),
  })
  // Signed out: nothing to send yet — the queue is flushed after the next sign-in.
  if (userId !== activeUserId) return
  // Suppress the realtime echo of our own change so the UI doesn't flicker
  // when the server round-trips the row back to us.
  markLocalEcho(entity, entityId)
  refreshPending()
  // Coalesce bursts (e.g. several store writes in one interaction) into a
  // single flush so we don't fire a request per mutation.
  scheduleFlush()
}

let flushTimer: ReturnType<typeof setTimeout> | null = null
let flushTimerDeadline = Infinity

// Coalesce flushes into a single timer, but an earlier-scheduled flush always
// wins: a long backoff wake-up must never delay newly enqueued ops.
function scheduleFlush(delay = 400): void {
  const deadline = Date.now() + delay
  if (flushTimer && flushTimerDeadline <= deadline) return
  if (flushTimer) clearTimeout(flushTimer)
  flushTimerDeadline = deadline
  flushTimer = setTimeout(() => {
    flushTimer = null
    flushTimerDeadline = Infinity
    void flushQueue()
  }, delay)
}

// Back-compat alias — existing callers keep working.
export function enqueueTaskOp(type: SyncOpType, entityId: string, payload: unknown): void {
  enqueueOp('task', type, entityId, payload)
}

async function pushOp(userId: string, op: SyncOp): Promise<void> {
  // Refresh the echo window at push time: the row hits the server now, so the
  // realtime event for our own write should still be suppressed.
  markLocalEcho(op.entity, op.entityId)
  switch (op.entity) {
    case 'task':
      return pushTaskOp(userId, op)
    case 'session':
      return pushSessionOp(userId, op)
    case 'cycle':
      return pushCycleOp(userId, op)
    case 'notification':
      return pushNotificationOp(userId, op)
    case 'setting':
      return pushSettingsOp(userId, op)
    case 'profile':
      return pushProfileOp(userId, op)
    case 'quote':
      return pushQuoteOp(userId, op)
    case 'quoteFlag':
      return pushQuoteFlagOp(userId, op)
    case 'quoteSettings':
      return pushQuoteSettingsOp(userId, op)
  }
}

// ── Start / stop ────────────────────────────────────────────────────────────

export async function startSync(userId?: string | null): Promise<void> {
  if (!userId) return
  if (!isValidUserId(userId)) {
    console.error('[sync] refusing to start: user id is not a valid uuid')
    setState({ status: 'error' })
    return
  }
  if (!enabled) {
    setState({ status: 'disabled' })
    return
  }
  // Guard against overlapping start passes (auth events can fire more than
  // once). Each pass carries a generation token; a stale pass stops writing.
  if (activeUserId === userId && startGeneration > 0) {
    void flushQueue()
    return
  }
  if (preparingFor === userId) return

  // A direct account switch (A → B without a sign-out in between): tear down
  // A's realtime subscription before touching the shared local store.
  if (activeUserId && activeUserId !== userId) {
    await stopSync()
  }

  const generation = ++startGeneration

  // Bind the device-wide store to this account BEFORE any pull/merge/flush.
  // Different owner → reset; untagged guest rows → explicit import prompt.
  // `activeUserId` stays null while the prompt is open so store actions can't
  // enqueue mutations for the new account.
  preparingFor = userId
  let decision: 'proceed' | 'abort'
  try {
    decision = await prepareLocalScopeForUser(userId, () => generation === startGeneration)
  } finally {
    if (preparingFor === userId) preparingFor = null
  }
  if (generation !== startGeneration) return
  if (decision === 'abort') {
    // Guest data kept on-device, sync paused until the user decides.
    setState({ status: 'disabled' })
    return
  }
  rememberUserId(userId)

  activeUserId = userId
  bindQuotesSync(userId, () => scheduleFlush())
  setState({ status: 'syncing' })

  // Wire retry triggers first, and idempotently: repeated starts must never
  // stack duplicate listeners (the previous leak).
  attachWindowListeners()

  // Normalise legacy local ids so rows can sync (tasks + notifications).
  normalizeLocalTaskIds()
  normalizeLocalNotificationIds(userId)

  // A fresh session is exactly when the server schema may have changed (the
  // user just ran a migration) — drop backoff timers so ops that failed on a
  // missing column retry immediately instead of waiting out up to 30 minutes.
  clearRetryBackoff(userId)

  // 1) Pull, merge, then 2) flush queue, then 3) subscribe to realtime.
  try {
    await pullAndMerge(userId)
    if (generation !== startGeneration) return
    await pullSecondary(userId)
    if (generation !== startGeneration) return
    // Quotes are independent of everything above: if their tables are missing or the
    // request fails this only logs, and tasks/settings/stats keep syncing.
    await syncQuotesFromCloud(userId)
    if (generation !== startGeneration) return
    await flushQueue()
    if (generation !== startGeneration) return
    await startRealtime(userId)
    if (generation !== startGeneration) return
    // flushQueue already published the honest post-flush status. Only refresh
    // the timestamp when that status is a fully drained success: deferred or
    // failed ops must not look like a completed sync.
    if (current.status === 'synced' && current.pending === 0) {
      setState({ lastSyncedAt: Date.now() })
    }
  } catch (e) {
    if (generation !== startGeneration) return
    console.error('[sync] start failed', e)
    setState({ status: isOnline() ? 'error' : 'offline' })
  }
}

function handleOffline() {
  setState({ status: 'offline' })
}

function attachWindowListeners() {
  if (typeof window === 'undefined') return
  if (onlineHandler) return // already attached — never stack duplicates
  onlineHandler = () => {
    void flushQueue()
  }
  visibilityHandler = () => {
    if (document.visibilityState === 'visible') void flushQueue()
  }
  window.addEventListener('online', onlineHandler)
  window.addEventListener('offline', handleOffline)
  document.addEventListener('visibilitychange', visibilityHandler)

  // Flush immediately the moment Supabase comes back after an outage.
  startHealthMonitor()
  if (!unsubHealth) {
    let previous = getSupabaseHealth()
    unsubHealth = subscribeSupabaseHealth((h) => {
      if (h === 'available' && previous === 'unavailable' && activeUserId) {
        void flushQueue()
      }
      previous = h
    })
  }
}

function detachWindowListeners() {
  if (typeof window === 'undefined') return
  if (onlineHandler) window.removeEventListener('online', onlineHandler)
  window.removeEventListener('offline', handleOffline)
  if (visibilityHandler) document.removeEventListener('visibilitychange', visibilityHandler)
  if (unsubHealth) unsubHealth()
  unsubHealth = null
  onlineHandler = null
  visibilityHandler = null
}

/** Send queued changes now (used before sign-out). Resolves when the attempt is over. */
export async function flushNow(): Promise<void> {
  await flushQueue()
}

export async function stopSync(): Promise<void> {
  // Invalidate any in-flight start pass so it cannot write state after stop.
  startGeneration += 1
  activeUserId = null
  preparingFor = null
  unbindQuotesSync()
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = null
    flushTimerDeadline = Infinity
  }
  stopRealtime()
  detachWindowListeners()
  setState({ status: 'disabled', pending: 0 })
}

// ── Internals ───────────────────────────────────────────────────────────────

function isOnline(): boolean {
  if (typeof navigator === 'undefined') return true
  return navigator.onLine !== false
}

function normalizeLocalTaskIds() {
  const state = useStore.getState()
  let changed = false
  const mapping = new Map<string, string>()
  const tasks = state.tasks.map((t) => {
    if (isUuid(t.id)) return t
    const next = newUuid()
    mapping.set(t.id, next)
    changed = true
    return { ...t, id: next }
  })
  if (!changed) return
  const activeTaskId = state.activeTaskId
    ? (mapping.get(state.activeTaskId) ?? state.activeTaskId)
    : state.activeTaskId
  useStore.setState({ tasks, activeTaskId })
}

async function pullAndMerge(userId: string) {
  const { tasks: serverTasks, rejectedIds } = await pullTasks(userId)
  const local = useStore.getState().tasks as SyncTask[]
  const syncedIds = readSyncedTaskIds(userId)

  // Classify local-only rows: known synced ids missing from the server were
  // deleted on another device (drop them); unknown ids are new local tasks.
  const queued = readQueue(userId).filter((o) => o.entity === 'task')
  const {
    tasks: merged,
    remoteDeletedIds,
    toCreate,
    toUpdate,
  } = mergePulledTasks(serverTasks, local, syncedIds, {
    deletedIds: new Set(queued.filter((o) => o.type === 'delete').map((o) => o.entityId)),
    changedIds: new Set(queued.filter((o) => o.type !== 'delete').map((o) => o.entityId)),
    rejectedIds: new Set(rejectedIds),
  })

  // Tasks present locally but never synced: keep + enqueue create (they were
  // authored before sync started, or while offline).
  toCreate.forEach(({ task: t, position }) => {
    enqueue(userId, {
      entity: 'task',
      type: 'create',
      entityId: t.id,
      payload: { ...t, position, updatedAt: t.updatedAt ?? t.createdAt },
      clientUpdatedAt: t.updatedAt ?? t.createdAt,
    })
  })

  // Rows edited here while no account was signed in, and never queued: push the whole
  // row (a partial update would leave the other fields of that edit behind).
  toUpdate.forEach(({ task: t, position }) => {
    const updatedAt = t.updatedAt ?? t.createdAt
    enqueue(userId, {
      entity: 'task',
      type: 'update',
      entityId: t.id,
      payload: { ...t, position, updatedAt },
      clientUpdatedAt: updatedAt,
    })
  })

  const state = useStore.getState()
  const activeTaskId =
    state.activeTaskId && remoteDeletedIds.includes(state.activeTaskId) ? null : state.activeTaskId
  const pendingTaskSwitch =
    state.pendingTaskSwitch && remoteDeletedIds.includes(state.pendingTaskSwitch)
      ? null
      : state.pendingTaskSwitch
  useStore.setState({ tasks: merged, activeTaskId, pendingTaskSwitch })

  // Refresh the per-account "known on the server" set. Union with the latest
  // stored ids that still exist locally so a create/update push finishing while
  // this pull was in flight is not forgotten. Remote deletions are absent from
  // `merged`, so they are pruned here.
  const nextSynced = new Set(serverTasks.map((t) => t.id))
  const finalIds = new Set(merged.map((t) => t.id))
  readSyncedTaskIds(userId).forEach((id) => {
    if (finalIds.has(id)) nextSynced.add(id)
  })
  writeSyncedTaskIds(userId, nextSynced)

  refreshPending()
}

async function pullSecondary(userId: string): Promise<void> {
  // Notifications: last-write-wins by id — server rows replace local ones, and
  // any local-only notifications remain (they'll push up via the queue).
  try {
    // Each source is independent: a failing optional source (statistics) must
    // not discard successfully pulled settings/notifications, and vice versa.
    const [notifsRes, settingsRes, statsRes] = await Promise.allSettled([
      pullNotifications(userId),
      pullSettings(userId),
      pullStats(userId),
    ])
    if (notifsRes.status === 'rejected')
      console.error('[sync] pullNotifications failed', notifsRes.reason)
    if (settingsRes.status === 'rejected')
      console.error('[sync] pullSettings failed', settingsRes.reason)
    if (statsRes.status === 'rejected') console.warn('[sync] pullStats failed', statsRes.reason)

    const remoteNotifs = notifsRes.status === 'fulfilled' ? notifsRes.value : []
    const remoteSettings = settingsRes.status === 'fulfilled' ? settingsRes.value : null
    const remoteStats = statsRes.status === 'fulfilled' ? statsRes.value : null

    const state = useStore.getState()
    // Server is the source of truth (same list on every device); local state
    // only adds what is still waiting in the queue. See notification.rules.ts.
    const pendingOps = readQueue(userId)
    const mergedNotifs = reconcileNotifications(remoteNotifs, state.notifications, pendingOps)

    const patch: Partial<ReturnType<typeof useStore.getState>> = {
      notifications: mergedNotifs,
    }

    // ── Statistics / history (server is the source of truth: DB triggers) ──
    if (remoteStats) {
      // Server rows are authoritative (so Streak / Today / Score match on every
      // device); only sessions still queued for upload are added on top.
      const dailyHistory = reconcileDaily(
        remoteStats.dailyHistory,
        state.dailyHistory,
        pendingOps,
      ).sort((a, b) => (a.date < b.date ? 1 : -1))
      patch.dailyHistory = dailyHistory

      const histById = new Map(state.sessionHistory.map((s) => [s.id, s]))
      const sessionHistory = remoteStats.sessionHistory.map((s) => ({
        ...s,
        // Prefer a locally known title, else resolve from the task list.
        taskTitle:
          histById.get(s.id)?.taskTitle ??
          state.tasks.find((t) => t.id === s.taskId)?.title ??
          null,
      }))
      const remoteIds = new Set(sessionHistory.map((s) => s.id))
      const localOnlyHist = state.sessionHistory.filter((s) => !remoteIds.has(s.id))
      patch.sessionHistory = dedupeHistory([...sessionHistory, ...localOnlyHist])
        .sort((a, b) => (a.completedAt < b.completedAt ? 1 : -1))
        .slice(0, 100)

      // "All time" is the sum of the server-backed days — identical on every device.
      patch.totalSessions = dailyHistory.reduce((s, d) => s + d.sessions, 0)
    }

    if (remoteSettings) {
      // Last-write-wins + never clobber edits still waiting in the queue.
      Object.assign(patch, settingsPatchFromRemote(userId, remoteSettings) ?? {})

      // The reverse case: settings changed here while signed out are newer than the
      // cloud copy and nothing is queued for them — send them.
      if (
        !hasPendingSettingsWrite(userId) &&
        state.settingsUpdatedAt &&
        !remoteSettingsWin(state.settingsUpdatedAt, remoteSettings.settingsUpdatedAt)
      ) {
        enqueueOp('setting', 'update', 'self', {
          settings: state.settings,
          dailyGoal: state.dailyGoal,
          weeklyGoal: state.weeklyGoal,
          monthlyGoal: state.monthlyGoal,
          soundVolume: state.soundVolume,
          userName: state.userName,
          settingsUpdatedAt: state.settingsUpdatedAt,
          settingsUpdatedBy: getDeviceId(),
        })
      }

      // Hydrate the last known timer snapshot. This is the authoritative
      // cross-device state, so restore it on any device (including this one
      // after a fresh sign-in, where local storage may be empty).
      const t = remoteSettings.activeTimer
      if (t) markTimerSnapshotSeen(t)
      // A timer that is already running on THIS device (page reload / sign-in
      // while counting down) is authoritative — never pause it from a snapshot.
      const localRunning = state.isRunning && state.endsAt != null && state.endsAt > Date.now()
      // …and a command older than the one this device already issued is stale.
      const staleSnapshot = !!t && (t.rev ?? 0) < (state.timerRev ?? 0)
      if (t && !localRunning && !staleSnapshot) {
        const settings = patch.settings ?? state.settings
        const today = todayIso()
        const snapshotDay = dateKey(new Date(t.updatedAt))
        const sameDay = snapshotDay === today
        const elapsed = t.isRunning
          ? Math.max(0, Math.floor((Date.now() - new Date(t.updatedAt).getTime()) / 1000))
          : 0
        const remaining = Math.max(0, t.timeLeft - elapsed)
        const fullDuration = durationsFor(settings)[t.mode]

        // A timer still counting down (started on another device, or on this one
        // before the local state was lost) keeps running here: mirror it from
        // its absolute end time instead of showing it as paused.
        const liveEndsAt = t.isRunning
          ? (t.endsAt ?? Date.parse(t.updatedAt) + t.timeLeft * 1000)
          : null
        const liveRunning = liveEndsAt != null && liveEndsAt > Date.now()

        patch.timerRev = t.rev ?? 0
        patch.mode = t.mode
        patch.isRunning = liveRunning
        patch.endsAt = liveRunning ? liveEndsAt : null
        patch.isMirroring = liveRunning && t.deviceId !== getDeviceId()
        patch.timerOwnerDeviceId = liveRunning ? t.deviceId : null
        if (liveRunning && liveEndsAt != null) {
          patch.timeLeft = Math.max(0, Math.ceil((liveEndsAt - Date.now()) / 1000))
          patch.sessionInProgress = true
          patch.sessionStartedAt = t.sessionStartedAt
        } else if (sameDay && t.sessionInProgress && remaining > 0) {
          // A session from today is still mid-flight — resume where it stopped.
          patch.timeLeft = remaining
          patch.sessionInProgress = true
          patch.sessionStartedAt = t.sessionStartedAt
        } else {
          // Stale (previous day) or finished snapshot — start the mode fresh
          // instead of showing a leftover 00:00.
          patch.timeLeft = remaining > 0 && sameDay ? remaining : fullDuration
          patch.sessionInProgress = false
          patch.sessionStartedAt = null
        }
        patch.activeTaskId = t.activeTaskId
        // Today's session counter is derived from the per-day statistics the
        // dashboards read, so it rolls over at midnight and never disagrees
        // with the Today / Performance panels.
        patch.sessionCount =
          (patch.dailyHistory ?? state.dailyHistory).find((d) => d.date === today)?.sessions ?? 0
      }
    }
    useStore.setState(patch)
  } catch (e) {
    console.warn('[sync] pullSecondary failed', e)
  }
}

// Supabase/PostgREST errors are plain objects (not Error instances) carrying
// `message` + `code` — e.g. PGRST204 "Could not find the 'category' column".
function describeError(e: unknown): string {
  if (e && typeof e === 'object') {
    const err = e as { message?: unknown; code?: unknown }
    const msg = typeof err.message === 'string' ? err.message : String(e)
    return typeof err.code === 'string' && err.code ? `${msg} [${err.code}]` : msg
  }
  return e instanceof Error ? e.message : String(e)
}

// How long a session op waits before re-checking whether the task create it
// references has reached the server yet (FK pomodoro_sessions.task_id).
const DEPENDENCY_RETRY_MS = 30_000

async function flushQueue(): Promise<void> {
  if (!activeUserId || !enabled) return
  if (!isOnline()) {
    setState({ status: 'offline' })
    return
  }
  if (flushing) return
  flushing = true
  setState({ status: 'syncing' })

  try {
    const userId = activeUserId
    // Work from a snapshot and walk it with an index. Failed ops are kept in
    // the queue and retried once their backoff expires — but one failing op
    // never blocks ops for other entities/tables: we keep walking the list and
    // only skip the ops that are still backing off.
    const ops = sortOpsForFlush(readQueue(userId))
    const now = Date.now()
    let failed = false
    let blockedByDependency = false
    // A schema error is a property of the TABLE, not of one row: once a task
    // op fails with PGRST204/42703, every other op on that table will fail
    // identically. So attempt one op per table per pass and park the rest
    // WITHOUT requesting — the browser logs every failed request itself, and
    // one request per pass is what keeps the console quiet. All of them stay
    // queued and retry at their backoff deadline, on the next app start or
    // online event (clearRetryBackoff), or when their row is edited.
    const schemaBlocked = new Map<SyncEntity, string>()
    for (const op of ops) {
      if (activeUserId !== userId) break
      if (op.nextRetryAt && op.nextRetryAt > now) {
        // Still in its backoff window after an earlier failure — a later
        // pass (see the wake-up below) will retry it.
        failed = true
        continue
      }
      const blockedMsg = schemaBlocked.get(op.entity)
      if (blockedMsg) {
        // Same table already failed with a schema error this pass: park it
        // with the same error instead of firing another doomed request.
        markOpError(userId, op.id, blockedMsg)
        failed = true
        continue
      }
      if (op.entity === 'session') {
        // Cross-table dependency: a session whose task_id points at a task
        // create that hasn't reached the server yet is a guaranteed FK 409.
        // Defer only when the task is missing locally and a create is still queued;
        // if the task already exists locally (or was just pushed earlier this pass)
        // we can attempt the session immediately.
        const ref = (op.payload as { task_id?: string | null } | null)?.task_id
        if (ref) {
          const hasLocalTask = !!useStore.getState().tasks.find((t) => t.id === ref)
          if (!hasLocalTask) {
            const queueNow = readQueue(userId)
            const hasPendingCreate = queueNow.some(
              (o) => o.entity === 'task' && o.type === 'create' && o.entityId === ref,
            )
            if (hasPendingCreate) {
              deferOp(userId, op.id, DEPENDENCY_RETRY_MS)
              blockedByDependency = true
              continue
            }
            // Orphan session (no local task, no pending create): do not defer
            // forever; on FK 23503 the catch block will strip task_id.
          }
        }
      }
      try {
        await pushOp(userId, op)
        // Remember successful task writes so a later pull can recognise a task
        // that another device deleted as a remote deletion, not a new local row.
        // Deletes deliberately keep their id until the next pull's refresh:
        // pull runs before flush, so a delete performed offline can re-add the
        // row locally for one pass; keeping the id lets that copy be dropped as
        // a remote deletion instead of being re-created.
        if (op.entity === 'task' && op.type !== 'delete') {
          addSyncedTaskId(userId, op.entityId)
        }
        if (op.entity === 'quote' && op.type !== 'delete') {
          addSyncedQuoteId(userId, op.entityId)
        }
        removeOp(userId, op.id)
      } catch (e) {
        const msg = describeError(e)
        // Log once per distinct failure — silent retries of the same error,
        // so a schema mismatch can't flood the console every flush.
        if (op.lastError !== msg) {
          console.error(`[sync] ${op.entity} ${op.type} failed for ${op.entityId}: ${msg}`)
        }
        if (isSchemaError(msg)) schemaBlocked.set(op.entity, msg)
        // FK violations on sessions (orphan task id): do not retry forever.
        // Strip task_id and re-enqueue once so the session itself is preserved.
        if (
          op.entity === 'session' &&
          isForeignKeyError(msg) &&
          op.type === 'create' &&
          !op.lastError?.includes('[orphan-task-stripped]')
        ) {
          const payload = op.payload as { task_id?: string | null } | null
          if (payload && payload.task_id) {
            removeOp(userId, op.id)
            enqueue(userId, {
              entity: 'session',
              type: 'create',
              entityId: op.entityId,
              payload: { ...(payload as Record<string, unknown>), task_id: null },
              clientUpdatedAt: op.clientUpdatedAt,
            })
            failed = true
            continue
          }
        }
        // Kept in the queue with exponential backoff (see syncQueue.ts); it
        // syncs on its own once the cause (e.g. a missing column) is fixed.
        markOpError(userId, op.id, msg)
        failed = true
      }
    }
    refreshPending()
    const status = computeSyncStatusAfterFlush(
      failed,
      blockedByDependency,
      isOnline(),
      current.pending,
    )
    setState({
      status,
      // Only a fully drained, successful pass counts as a sync point.
      lastSyncedAt: status === 'synced' ? Date.now() : current.lastSyncedAt,
    })
    // Retry whatever is still queued: ops enqueued mid-pass are eligible
    // immediately, failed ones at their backoff deadline (never a busy loop).
    const pending = readQueue(userId)
    if (pending.length) {
      const earliest = pending.reduce((min, o) => Math.min(min, o.nextRetryAt ?? 0), Infinity)
      scheduleFlush(Math.max(1000, earliest - Date.now()))
    }
  } finally {
    flushing = false
  }
}
