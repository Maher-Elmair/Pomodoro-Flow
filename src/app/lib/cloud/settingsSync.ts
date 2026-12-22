// ─────────────────────────────────────────────────────────────────────────────
// User settings ↔ Supabase (upsert on change, pull on start).
// Fields not covered by the DB schema (sound flags, dailyGoal, activeSounds)
// live in the `extra` jsonb column so nothing is lost.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '@/integrations/supabase/client'
import type { Json } from '@/integrations/supabase/types'
import type { Settings } from '@/app/domain/pomodoro/timer.types'
import {
  DEFAULT_SETTINGS,
  HEADER_POSITIONS,
  type HeaderPosition,
} from '@/app/domain/pomodoro/timer.types'
import type { SyncOp } from './syncQueue'
import { resolveShortcuts } from '@/app/domain/shortcuts/shortcuts'
import { dbUserSettingsRowSchema, parseRow, settingsExtraSchema } from './schemas'

export interface ActiveTimerSnapshot {
  deviceId: string
  mode: 'pomodoro' | 'shortBreak' | 'longBreak'
  timeLeft: number
  endsAt: number | null
  isRunning: boolean
  sessionInProgress: boolean
  sessionStartedAt: string | null
  activeTaskId: string | null
  sessionCount: number
  /** Monotonic command counter — the highest revision wins on every device. */
  rev: number
  updatedAt: string
}

export interface SettingsPayload {
  settings?: Settings
  dailyGoal?: number
  weeklyGoal?: number
  monthlyGoal?: number
  soundVolume?: number
  userName?: string
  activeTimer?: ActiveTimerSnapshot | null
  timerOnly?: boolean
  settingsUpdatedAt?: string
  settingsUpdatedBy?: string
}

/**
 * Merge two queued payloads so a timer-only broadcast can never replace a
 * pending full-settings write (which silently dropped theme / volume changes).
 * Settings fields come from the newest payload that carries them; the timer
 * snapshot always comes from the newest payload.
 */
function mergePayloads(older: SettingsPayload, newer: SettingsPayload): SettingsPayload {
  const merged: SettingsPayload = { ...older, ...newer }
  if (newer.settings === undefined && older.settings !== undefined) {
    merged.settings = older.settings
    merged.dailyGoal = older.dailyGoal
    merged.weeklyGoal = older.weeklyGoal
    merged.monthlyGoal = older.monthlyGoal
    merged.soundVolume = older.soundVolume
    merged.userName = older.userName
    merged.settingsUpdatedAt = older.settingsUpdatedAt
    merged.settingsUpdatedBy = older.settingsUpdatedBy
  }
  merged.timerOnly = !!older.timerOnly && !!newer.timerOnly
  if (newer.activeTimer === undefined && older.activeTimer !== undefined) {
    merged.activeTimer = older.activeTimer
  }
  return merged
}

// Coalesce concurrent pushes into a single serialized drain loop. (The previous
// implementation re-queued the payload it had just pushed, so it re-upserted
// user_settings forever — every write fired a realtime event on every other tab
// / device, which re-applied the settings and made the theme flicker.)
let drainInFlight: Promise<void> | null = null
let queuedSettings: { userId: string; payload: SettingsPayload } | null = null

export function pushSettingsOp(userId: string, op: SyncOp): Promise<void> {
  if (op.type !== 'create' && op.type !== 'update') return Promise.resolve()
  const p = op.payload as SettingsPayload
  queuedSettings = {
    userId,
    payload:
      queuedSettings && queuedSettings.userId === userId
        ? mergePayloads(queuedSettings.payload, p)
        : p,
  }
  if (drainInFlight) return drainInFlight
  drainInFlight = (async () => {
    try {
      while (queuedSettings) {
        const job = queuedSettings
        queuedSettings = null
        await pushSettingsOpImpl(job.userId, job.payload)
      }
    } finally {
      drainInFlight = null
    }
  })()
  return drainInFlight
}

/**
 * Writes settings through the push_user_settings RPC.
 *
 * The merge of the `extra` blob happens inside a single UPDATE statement on the server,
 * so two devices writing at the same time cannot overwrite each other's keys (the previous
 * read-modify-write cycle on the client lost updates). The server also drops a timer
 * snapshot whose revision is older than the stored one.
 */
async function pushSettingsOpImpl(userId: string, p: SettingsPayload): Promise<void> {
  // The RPC resolves the row from the authenticated session, so userId is only used
  // to make sure the queued payload still belongs to the signed-in account.
  const { data: sessionData } = await supabase.auth.getSession()
  if (sessionData.session && sessionData.session.user.id !== userId) return

  if (p.timerOnly) {
    if (p.activeTimer === undefined) return
    const { error } = await supabase.rpc('push_user_settings', {
      p_timer: p.activeTimer as unknown as Json,
      p_set_timer: true,
    })
    if (error) throw error
    return
  }

  const s = p.settings
  if (!s) return

  const extra: Record<string, Json | undefined> = {
    uiSoundsEnabled: s.uiSoundsEnabled,
    hoverSoundsEnabled: s.hoverSoundsEnabled,
    tooltipsEnabled: s.tooltipsEnabled,
    headerPosition: s.headerPosition,
    headerFloating: s.headerFloating,
    requireTaskForSession: s.requireTaskForSession,
    idleDetectionEnabled: s.idleDetectionEnabled,
    idleTimeoutMinutes: s.idleTimeoutMinutes,
    allowMultipleAmbientSounds: s.allowMultipleAmbientSounds,
    dailyGoal: p.dailyGoal ?? s.dailyGoal,
    shortcuts: s.shortcuts as unknown as Json,
  }
  if (p.weeklyGoal !== undefined) extra.weeklyGoal = p.weeklyGoal
  if (p.monthlyGoal !== undefined) extra.monthlyGoal = p.monthlyGoal
  if (p.soundVolume !== undefined) extra.soundVolume = p.soundVolume
  if (p.userName !== undefined) extra.userName = p.userName
  if (p.settingsUpdatedAt !== undefined) extra.settingsUpdatedAt = p.settingsUpdatedAt
  if (p.settingsUpdatedBy !== undefined) extra.settingsUpdatedBy = p.settingsUpdatedBy

  const columns: Record<string, Json> = {
    theme: s.theme,
    notifications_enabled: s.notificationsEnabled,
    sound_enabled: s.soundEnabled,
    pomodoro_duration_minutes: s.pomodoroDuration,
    short_break_duration_minutes: s.shortBreakDuration,
    long_break_duration_minutes: s.longBreakDuration,
    auto_start_breaks: s.autoStartBreaks,
    auto_start_pomodoros: s.autoStartSessions,
  }

  const args: {
    p_columns: Json
    p_extra: Json
    p_timer?: Json
    p_set_timer: boolean
  } = {
    p_columns: columns,
    p_extra: extra,
    p_set_timer: p.activeTimer !== undefined,
  }
  if (p.activeTimer !== undefined) args.p_timer = p.activeTimer as unknown as Json

  const { error } = await supabase.rpc('push_user_settings', args)
  if (error) throw error
}

export interface PulledSettings {
  settings: Settings
  dailyGoal?: number
  weeklyGoal?: number
  monthlyGoal?: number
  soundVolume?: number
  userName?: string
  activeTimer?: ActiveTimerSnapshot | null
  settingsUpdatedAt?: string
}

export async function pullSettings(userId: string): Promise<PulledSettings | null> {
  const { data, error } = await supabase
    .from('user_settings')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  // Validate the row and the free-form `extra` blob before it becomes state.
  const row = parseRow(dbUserSettingsRowSchema, data, 'user_settings')
  if (!row) return null
  const extraParsed = settingsExtraSchema.safeParse(data.extra ?? {})
  if (!extraParsed.success) {
    console.warn('[sync] invalid user_settings.extra ignored:', extraParsed.error.issues)
  }
  const extra = (extraParsed.success ? extraParsed.data : {}) as Record<string, unknown>
  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    pomodoroDuration: data.pomodoro_duration_minutes ?? DEFAULT_SETTINGS.pomodoroDuration,
    shortBreakDuration: data.short_break_duration_minutes ?? DEFAULT_SETTINGS.shortBreakDuration,
    longBreakDuration: data.long_break_duration_minutes ?? DEFAULT_SETTINGS.longBreakDuration,
    autoStartBreaks: !!data.auto_start_breaks,
    autoStartSessions: !!data.auto_start_pomodoros,
    notificationsEnabled: data.notifications_enabled ?? true,
    soundEnabled: data.sound_enabled ?? true,
    uiSoundsEnabled: (extra.uiSoundsEnabled as boolean) ?? DEFAULT_SETTINGS.uiSoundsEnabled,
    hoverSoundsEnabled:
      (extra.hoverSoundsEnabled as boolean) ?? DEFAULT_SETTINGS.hoverSoundsEnabled,
    tooltipsEnabled: (extra.tooltipsEnabled as boolean) ?? DEFAULT_SETTINGS.tooltipsEnabled,
    headerPosition: HEADER_POSITIONS.includes(extra.headerPosition as HeaderPosition)
      ? (extra.headerPosition as HeaderPosition)
      : DEFAULT_SETTINGS.headerPosition,
    headerFloating: (extra.headerFloating as boolean) ?? DEFAULT_SETTINGS.headerFloating,
    requireTaskForSession:
      (extra.requireTaskForSession as boolean) ?? DEFAULT_SETTINGS.requireTaskForSession,
    idleDetectionEnabled:
      (extra.idleDetectionEnabled as boolean) ?? DEFAULT_SETTINGS.idleDetectionEnabled,
    idleTimeoutMinutes: (extra.idleTimeoutMinutes as number) ?? DEFAULT_SETTINGS.idleTimeoutMinutes,
    allowMultipleAmbientSounds:
      (extra.allowMultipleAmbientSounds as boolean) ?? DEFAULT_SETTINGS.allowMultipleAmbientSounds,
    theme: (data.theme as Settings['theme']) ?? DEFAULT_SETTINGS.theme,
    dailyGoal: (extra.dailyGoal as number) ?? DEFAULT_SETTINGS.dailyGoal,
    shortcuts: resolveShortcuts(extra.shortcuts as Record<string, unknown> | undefined),
  }
  return {
    settings,
    dailyGoal: extra.dailyGoal as number | undefined,
    weeklyGoal: extra.weeklyGoal as number | undefined,
    monthlyGoal: extra.monthlyGoal as number | undefined,
    soundVolume: extra.soundVolume as number | undefined,
    userName: extra.userName as string | undefined,
    activeTimer: (extra.activeTimer as ActiveTimerSnapshot | undefined) ?? null,
    settingsUpdatedAt: extra.settingsUpdatedAt as string | undefined,
  }
}

export async function pushProfileOp(userId: string, op: SyncOp): Promise<void> {
  if (op.type !== 'update') return
  const p = op.payload as { display_name?: string; avatar_url?: string | null }
  const { error } = await supabase.from('profiles').update(p).eq('id', userId)
  if (error) throw error
}
