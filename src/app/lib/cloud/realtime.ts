// ─────────────────────────────────────────────────────────────────────────────
// Cross-Device Realtime — Supabase postgres_changes subscriptions.
//
// A single manager owns all channels for the signed-in user. Each channel is
// filtered by user_id so only that account's rows are broadcast.
//
// Echo suppression: whenever the local device pushes a mutation via the sync
// queue, `markLocalEcho(entity, entityId)` is called; realtime events whose
// updated_at/created_at is within the recent window and matches an echoed id
// are ignored to prevent the local optimistic state from being overwritten
// with the server-round-tripped copy (which would flicker the UI).
// ─────────────────────────────────────────────────────────────────────────────

import type { RealtimeChannel, RealtimePostgresChangesPayload } from '@supabase/supabase-js'
import { supabase } from '@/integrations/supabase/client'
import { useStore, type Task } from '@/app/store/useStore'
import type {
  NotificationItem,
  NotificationType,
} from '@/app/domain/notifications/notification.types'
import type { DailyStats, SessionHistoryItem } from '@/app/domain/stats/stats.types'
import { dedupeHistory } from '@/app/domain/stats/stats.rules'
import { reconcileDaily } from '@/app/domain/stats/dailyReconcile.rules'
import { capNotifications } from '@/app/domain/notifications/notification.rules'
import { readQueue } from './syncQueue'
import { pullSettings, type ActiveTimerSnapshot } from './settingsSync'
import { endsAtForSnapshot, shouldApplySnapshot, snapshotKeyOf } from './timerSnapshot.rules'
import { rowToTask, type DbTaskRow } from './tasksSync'
import { remainingSeconds } from '@/app/domain/pomodoro/timer.rules'
import { settingsPatchFromRemote } from './settingsApply'
import { syncQuotesFromCloud } from './quotesSync'

const channels: RealtimeChannel[] = []
const echoes = new Map<string, number>()
const ECHO_TTL = 4000

function echoKey(entity: string, entityId: string): string {
  return `${entity}:${entityId}`
}

export function markLocalEcho(entity: string, entityId: string): void {
  echoes.set(echoKey(entity, entityId), Date.now())
}

function isRecentEcho(entity: string, entityId: string): boolean {
  const t = echoes.get(echoKey(entity, entityId))
  if (!t) return false
  if (Date.now() - t > ECHO_TTL) {
    echoes.delete(echoKey(entity, entityId))
    return false
  }
  return true
}

// ── Row-shape helpers ───────────────────────────────────────────────────────
// Row → Task mapping is shared with tasksSync (single source of truth) so a
// realtime event carries the same fields as a full pull — notably `notes`,
// `archivedAt` and the 'urgent' → 'high' priority collapse. Without them an
// update from another device would wipe notes/archived status locally.

function applyTaskEvent(payload: RealtimePostgresChangesPayload<DbTaskRow>) {
  const { eventType, new: newRow, old: oldRow } = payload
  const id = (newRow as DbTaskRow)?.id ?? (oldRow as DbTaskRow)?.id
  if (!id) return
  if (isRecentEcho('task', id)) return

  const state = useStore.getState()
  if (eventType === 'DELETE') {
    if (!state.tasks.some((t) => t.id === id)) return
    useStore.setState({
      tasks: state.tasks.filter((t) => t.id !== id),
      activeTaskId: state.activeTaskId === id ? null : state.activeTaskId,
    })
    return
  }
  const row = newRow as DbTaskRow
  const incoming = {
    ...rowToTask(row),
    updatedAt: rowToTask(row).updatedAt,
  } as Task & { updatedAt: string }
  const idx = state.tasks.findIndex((t) => t.id === id)
  const next = [...state.tasks]
  if (idx >= 0) {
    const local = state.tasks[idx] as Task & { updatedAt?: string }
    const localUpdated = local.updatedAt ?? local.createdAt
    // LWW: only apply if the server row is same-or-newer than local.
    if (Date.parse(incoming.updatedAt) < Date.parse(localUpdated)) return
    next[idx] = { ...incoming, position: incoming.position ?? local.position }
  } else {
    next.push({ ...incoming, position: incoming.position })
  }
  // Keep order consistent by server position; fall back to array order for
  // rows missing position (older data) rather than shoving them to one end.
  next.sort((a, b) => {
    const pa = a.position
    const pb = b.position
    if (pa === undefined && pb === undefined) return 0
    if (pa === undefined) return 1
    if (pb === undefined) return -1
    return pa - pb
  })
  useStore.setState({ tasks: next })
}

// ── Notifications ───────────────────────────────────────────────────────────

interface DbNotifRow {
  id: string
  user_id: string
  type: string
  title: string
  message: string
  is_read: boolean
  created_at: string
  data: { local_type?: string } | null
}

function rowToNotif(row: DbNotifRow): NotificationItem {
  const local = row.data?.local_type as NotificationType | undefined
  return {
    id: row.id,
    type: local ?? (row.type === 'success' ? 'task_complete' : 'session_complete'),
    title: row.title,
    message: row.message,
    read: !!row.is_read,
    timestamp: row.created_at,
  }
}

function applyNotifEvent(payload: RealtimePostgresChangesPayload<DbNotifRow>) {
  const { eventType, new: newRow, old: oldRow } = payload
  const id = (newRow as DbNotifRow)?.id ?? (oldRow as DbNotifRow)?.id
  if (!id) return
  if (isRecentEcho('notification', id)) return

  const state = useStore.getState()
  if (eventType === 'DELETE') {
    useStore.setState({ notifications: state.notifications.filter((n) => n.id !== id) })
    return
  }
  const incoming = rowToNotif(newRow as DbNotifRow)
  const idx = state.notifications.findIndex((n) => n.id === id)
  const next = [...state.notifications]
  if (idx >= 0) next[idx] = incoming
  else next.unshift(incoming)
  // Newest first, same cap on every device.
  useStore.setState({ notifications: capNotifications(next) })
}

// A local timer action (broadcast) means this device now owns the session,
// so stop mirroring: a remote snapshot must never override it.
export function markLocalTimerOwner(): void {
  if (useStore.getState().isMirroring) {
    useStore.setState({ isMirroring: false })
  }
}

// ── User settings (includes timer snapshot + name/goals/sounds) ─────────────

// Only the newest request may apply its result: two quick events (start → pause)
// start two pulls, and the OLD pull answering last used to put the mirror back
// into "running" while the owner had already paused.
let settingsApplySeq = 0
// Identity of the last timer snapshot applied here. Re-applying an unchanged
// snapshot (every poll) must not re-anchor the countdown.
let lastAppliedSnapshot = ''

async function applySettingsEvent(userId: string) {
  // NOTE: no "echo" short-circuit here. It used to drop every event that arrived
  // within 4 s of this device's own push — which is exactly when a command from
  // another device lands, so a Pause could be silently swallowed. Ordering is now
  // decided by the revision number (timerSnapshot.rules.ts), not by timing.
  const seq = ++settingsApplySeq
  try {
    const pulled = await pullSettings(userId)
    if (seq !== settingsApplySeq) return
    if (!pulled) return
    // Settings (theme, goals, volume…) only change local state through the
    // shared last-write-wins gate — see settingsApply.ts.
    const patch: Record<string, unknown> = settingsPatchFromRemote(userId, pulled) ?? {}

    const t = pulled.activeTimer
    const myDevice = getDeviceId()
    const local = useStore.getState()
    if (t) {
      // A snapshot that CHANGED since we last looked was just broadcast (events
      // fire the moment the row changes) → fresh. The first one seen after
      // sign-in / reload may be old → absolute end time.
      const key = snapshotKeyOf(t)
      const isNew = key !== lastAppliedSnapshot
      const isFresh = isNew && lastAppliedSnapshot !== '' && t.deviceId !== myDevice
      lastAppliedSnapshot = key

      if (isNew && shouldApplySnapshot(t, local)) {
        const endsAt = endsAtForSnapshot(t, isFresh)
        const stillRunning = t.isRunning && endsAt != null && endsAt > Date.now()
        const mine = t.deviceId === myDevice
        patch.mode = t.mode
        patch.timeLeft = stillRunning && endsAt ? remainingSeconds(endsAt) : t.timeLeft
        patch.isRunning = stillRunning
        patch.endsAt = stillRunning ? endsAt : null
        patch.sessionInProgress = t.sessionInProgress
        patch.sessionStartedAt = t.sessionStartedAt
        patch.activeTaskId = t.activeTaskId
        patch.isMirroring = !mine
        patch.timerOwnerDeviceId = t.deviceId
        patch.timerRev = t.rev
      }
    }
    if (Object.keys(patch).length > 0) useStore.setState(patch as never)
  } catch (e) {
    console.warn('[realtime] settings apply failed', e)
  }
}

// ── Statistics: pull latest daily rows on any change ────────────────────────

interface DbDailyRow {
  user_id: string
  date: string
  focus_minutes: number
  completed_sessions: number
  completed_tasks: number
}

async function refreshDailyStats(userId: string) {
  try {
    const { data, error } = await supabase
      .from('daily_statistics')
      .select('date, focus_minutes, completed_sessions, completed_tasks')
      .eq('user_id', userId)
      .order('date', { ascending: false })
    if (error) throw error
    const rows = (data ?? []) as DbDailyRow[]
    const incoming: DailyStats[] = rows.map((r) => ({
      date: r.date,
      sessions: r.completed_sessions,
      focusMinutes: r.focus_minutes,
    }))
    // This query only returns the latest window (60 days). Merge by date
    // instead of replacing the store, otherwise every realtime tick would
    // permanently drop older days (and localStorage would persist the loss).
    // Server rows win for the days they cover (so every device ends up with the
    // same days / streak); only sessions still queued for upload are added.
    const dailyHistory = reconcileDaily(
      incoming,
      useStore.getState().dailyHistory,
      readQueue(userId),
    )
    // "All time" is always the sum of the same per-day rows, on every device.
    const totalSessions = dailyHistory.reduce((s, d) => s + d.sessions, 0)
    useStore.setState({ dailyHistory, totalSessions })
  } catch (e) {
    console.warn('[realtime] daily stats refresh failed', e)
  }
}

// ── Sessions history mirror ─────────────────────────────────────────────────

interface DbSessionRow {
  id: string
  user_id: string
  task_id: string | null
  session_type: 'focus' | 'short_break' | 'long_break'
  duration_seconds: number
  ended_at: string | null
  completed: boolean
}

async function applySessionEvent(
  payload: RealtimePostgresChangesPayload<DbSessionRow>,
  userId: string,
) {
  if (payload.eventType !== 'INSERT') return
  const row = payload.new as DbSessionRow
  if (!row.completed) return
  if (isRecentEcho('session', row.id)) return
  const state = useStore.getState()
  if (state.sessionHistory.some((s) => s.id === row.id)) return
  const task = state.tasks.find((t) => t.id === row.task_id)
  const item: SessionHistoryItem = {
    id: row.id,
    taskId: row.task_id,
    taskTitle: task?.title ?? null,
    mode:
      row.session_type === 'focus'
        ? 'pomodoro'
        : row.session_type === 'short_break'
          ? 'shortBreak'
          : 'longBreak',
    duration: Math.round(row.duration_seconds / 60),
    completedAt: row.ended_at ?? new Date().toISOString(),
  }
  useStore.setState({
    sessionHistory: dedupeHistory([item, ...state.sessionHistory]).slice(0, 100),
  })
  // Stats will be refreshed by the daily_statistics trigger fanout.
  void refreshDailyStats(userId)
}

// ── Quotes: any change to the three quote tables re-fetches and merges them ──
// The data is tiny (max 20 custom quotes), and re-merging is idempotent: our own
// echo changes nothing, so a single refresh path covers inserts, edits and deletes.

let quotesRefreshTimer: ReturnType<typeof setTimeout> | null = null

function scheduleQuotesRefresh(userId: string, delay = 300) {
  if (quotesRefreshTimer) clearTimeout(quotesRefreshTimer)
  quotesRefreshTimer = setTimeout(() => {
    quotesRefreshTimer = null
    void syncQuotesFromCloud(userId)
  }, delay)
}

// ── Public lifecycle ────────────────────────────────────────────────────────

export async function startRealtime(userId: string): Promise<void> {
  stopRealtime()
  const filter = `user_id=eq.${userId}`

  const tasksCh = supabase
    .channel(`rt:tasks:${userId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'tasks', filter },
      applyTaskEvent,
    )
    .subscribe()

  const notifCh = supabase
    .channel(`rt:notifications:${userId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'notifications', filter },
      applyNotifEvent,
    )
    .subscribe()

  const settingsCh = supabase
    .channel(`rt:user_settings:${userId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'user_settings', filter },
      () => {
        void applySettingsEvent(userId)
      },
    )
    // (Re)connected → fetch the current shared timer state right away, so a
    // device that was offline or asleep catches up without a page refresh.
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') void applySettingsEvent(userId)
    })

  const statsCh = supabase
    .channel(`rt:daily_statistics:${userId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'daily_statistics', filter },
      () => {
        void refreshDailyStats(userId)
      },
    )
    .subscribe()

  const sessionsCh = supabase
    .channel(`rt:pomodoro_sessions:${userId}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'pomodoro_sessions', filter },
      (p) => {
        void applySessionEvent(p as RealtimePostgresChangesPayload<DbSessionRow>, userId)
      },
    )
    .subscribe()

  // One channel for the three quote tables. (Re)connected → refresh right away, so a
  // device that was offline catches up without a page reload.
  const quotesCh = supabase.channel(`rt:quotes:${userId}`)
  for (const table of ['custom_quotes', 'quote_flags', 'quote_settings']) {
    quotesCh.on('postgres_changes', { event: '*', schema: 'public', table, filter }, () =>
      scheduleQuotesRefresh(userId),
    )
  }
  quotesCh.subscribe((status) => {
    if (status === 'SUBSCRIBED') scheduleQuotesRefresh(userId, 0)
    // Say so when live updates are unavailable: the polling below still keeps quotes
    // in sync, but it is worth knowing why (e.g. the tables are not in the realtime publication)
    else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      console.warn(`[sync] quotes realtime ${status} — falling back to polling every 15s`)
    }
  })

  channels.push(tasksCh, notifCh, settingsCh, statsCh, sessionsCh, quotesCh)

  // Safety net: realtime messages can be dropped (sleeping laptop, background
  // tab, flaky socket). While this device mirrors a running timer, re-check the
  // owner's snapshot every few seconds so a pause/stop is never missed.
  // Quotes use the same tick: realtime delivers within a second, and if it ever does
  // not, they still converge within ~15 seconds.
  let pollTicks = 0
  const poll = setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return
    const s = useStore.getState()
    if (s.isMirroring && s.isRunning) void applySettingsEvent(userId)
    pollTicks += 1
    if (pollTicks % 4 === 0) scheduleQuotesRefresh(userId, 0)
  }, 4000)
  const onVisible = () => {
    if (document.hidden) return
    void applySettingsEvent(userId)
    // Deletes are the one change realtime may not deliver, so catch up on focus too
    scheduleQuotesRefresh(userId)
  }
  // Back online: let the queued commands flush first, then adopt the newest state.
  const onOnline = () => {
    setTimeout(() => {
      void applySettingsEvent(userId)
      void refreshDailyStats(userId)
      scheduleQuotesRefresh(userId, 0)
    }, 1500)
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
  if (typeof window !== 'undefined') window.addEventListener('online', onOnline)
  stopExtras = () => {
    clearInterval(poll)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
    if (typeof window !== 'undefined') window.removeEventListener('online', onOnline)
  }

  // Initial stats hydration so device B sees today's numbers on load.
  void refreshDailyStats(userId)
}

/** Remember the snapshot the initial pull already applied (so it is not re-anchored). */
export function markTimerSnapshotSeen(t: ActiveTimerSnapshot): void {
  lastAppliedSnapshot = snapshotKeyOf(t)
}

let stopExtras: (() => void) | null = null

export function stopRealtime(): void {
  stopExtras?.()
  stopExtras = null
  if (quotesRefreshTimer) clearTimeout(quotesRefreshTimer)
  quotesRefreshTimer = null
  lastAppliedSnapshot = ''
  while (channels.length > 0) {
    const ch = channels.pop()
    if (ch) void supabase.removeChannel(ch)
  }
  echoes.clear()
}

// ── Device id (per browser install) ─────────────────────────────────────────

const DEVICE_KEY = 'focusflow:deviceId'

export function getDeviceId(): string {
  if (typeof window === 'undefined') return 'server'
  let id = window.localStorage.getItem(DEVICE_KEY)
  if (!id) {
    id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    window.localStorage.setItem(DEVICE_KEY, id)
  }
  return id
}
