// ─────────────────────────────────────────────────────────────────────────────
// Runtime validation for everything that crosses the Supabase → app boundary.
//
// Rationale: the generated TypeScript types describe the schema we *expect*.
// They are erased at runtime, so a schema drift, a partial row, or a NULL in a
// column we assumed non-null silently becomes `undefined` deep inside the
// store. These schemas are derived from the actual table definitions
// (see `src/integrations/supabase/types.ts`) and are intentionally lenient:
// a bad row is dropped and logged, never allowed to crash a sync pass.
// ─────────────────────────────────────────────────────────────────────────────

import { z } from 'zod'

export const uuidSchema = z.string().uuid()

/** Timestamps are validated as parseable dates, not just strings. */
const isoDate = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), { message: 'invalid timestamp' })

// ── tasks ───────────────────────────────────────────────────────────────────
export const dbTaskRowSchema = z.object({
  id: uuidSchema,
  user_id: uuidSchema,
  title: z.string(),
  description: z.string().nullable().optional().default(null),
  status: z.enum(['pending', 'in_progress', 'completed', 'archived']),
  priority: z.enum(['low', 'medium', 'high', 'urgent']),
  category: z.string().nullable().optional().default(null),
  estimated_pomodoros: z.number().int().nullable().optional().default(null),
  completed_pomodoros: z.number().int().nullable().optional().default(null),
  completed_at: isoDate.nullable().optional().default(null),
  archived_at: isoDate.nullable().optional().default(null),
  notes: z.string().nullable().optional().default(null),
  position: z.number().int().nullable().optional().default(null),
  created_at: isoDate,
  updated_at: isoDate,
})
export type DbTaskRowParsed = z.infer<typeof dbTaskRowSchema>

// ── notifications ───────────────────────────────────────────────────────────
export const dbNotificationRowSchema = z.object({
  id: uuidSchema,
  type: z.enum(['info', 'success', 'warning', 'error', 'reminder']),
  title: z.string(),
  message: z.string().nullable().optional().default(null),
  is_read: z.boolean(),
  created_at: isoDate,
  data: z.unknown().nullable().optional(),
})

// ── statistics ──────────────────────────────────────────────────────────────
export const dbDailyStatsRowSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  focus_minutes: z.number().int().nullable().optional().default(0),
  completed_sessions: z.number().int().nullable().optional().default(0),
})

export const dbSessionRowSchema = z.object({
  id: uuidSchema,
  task_id: uuidSchema.nullable().optional().default(null),
  session_type: z.enum(['focus', 'short_break', 'long_break']),
  duration_seconds: z.number().int().nonnegative(),
  started_at: isoDate,
  ended_at: isoDate.nullable().optional().default(null),
})

// ── user_settings ───────────────────────────────────────────────────────────
export const activeTimerSnapshotSchema = z.object({
  deviceId: z.string(),
  mode: z.enum(['pomodoro', 'shortBreak', 'longBreak']),
  timeLeft: z.number().int().nonnegative(),
  endsAt: z.number().nullable().optional().default(null),
  isRunning: z.boolean(),
  sessionInProgress: z.boolean(),
  sessionStartedAt: isoDate.nullable().default(null),
  activeTaskId: z.string().nullable().default(null),
  sessionCount: z.number().int().nonnegative().catch(0),
  rev: z.number().int().nonnegative().catch(0),
  updatedAt: isoDate,
})

export const settingsExtraSchema = z
  .object({
    uiSoundsEnabled: z.boolean().optional(),
    hoverSoundsEnabled: z.boolean().optional(),
    tooltipsEnabled: z.boolean().optional(),
    headerPosition: z.string().optional(),
    headerFloating: z.boolean().optional(),
    requireTaskForSession: z.boolean().optional(),
    idleDetectionEnabled: z.boolean().optional(),
    idleTimeoutMinutes: z.number().optional(),
    allowMultipleAmbientSounds: z.boolean().optional(),
    dailyGoal: z.number().optional(),
    weeklyGoal: z.number().optional(),
    monthlyGoal: z.number().optional(),
    soundVolume: z.number().optional(),
    userName: z.string().optional(),
    settingsUpdatedAt: z.string().optional(),
    settingsUpdatedBy: z.string().optional(),
    // A malformed snapshot must never break sign-in — fall back to null.
    activeTimer: activeTimerSnapshotSchema.nullable().catch(null).optional(),
  })
  .passthrough()

export const dbUserSettingsRowSchema = z
  .object({
    theme: z.string().nullable().optional(),
    notifications_enabled: z.boolean().nullable().optional(),
    sound_enabled: z.boolean().nullable().optional(),
    pomodoro_duration_minutes: z.number().int().positive().nullable().optional(),
    short_break_duration_minutes: z.number().int().positive().nullable().optional(),
    long_break_duration_minutes: z.number().int().positive().nullable().optional(),
    auto_start_breaks: z.boolean().nullable().optional(),
    auto_start_pomodoros: z.boolean().nullable().optional(),
    extra: z.unknown().nullable().optional(),
  })
  .passthrough()

// ── quotes ──────────────────────────────────────────────────────────────────
export const dbCustomQuoteRowSchema = z.object({
  id: uuidSchema,
  text: z.string().min(1),
  author: z.string().nullable().optional().default(''),
  source: z.string().nullable().optional().default(null),
  created_at: isoDate,
  updated_at: isoDate,
})

export const dbQuoteFlagRowSchema = z.object({
  quote_id: z.string().min(1).max(64),
  is_favorite: z.boolean(),
  is_hidden: z.boolean(),
  updated_at: isoDate,
})

export const dbQuoteSettingsRowSchema = z.object({
  pinned_id: z.string().min(1).max(64).nullable().optional().default(null),
  only_custom: z.boolean(),
  text_direction: z.enum(['auto', 'ltr', 'rtl']).catch('auto'),
  show_source_on_card: z.boolean(),
  favorites_only: z.boolean().optional().default(false),
  current_id: z.string().min(1).max(64).nullable().optional().default(null),
  current_day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}/)
    .nullable()
    .optional()
    .default(null),
  updated_at: isoDate,
})

// ── helpers ─────────────────────────────────────────────────────────────────

export interface ParsedRows<T> {
  /** Rows that passed validation. */
  valid: T[]
  /**
   * Ids of rows that failed validation. A row that is present on the server but
   * invalid must never be mistaken for a row that was deleted, so callers that
   * reconcile deletions need these ids.
   */
  rejectedIds: string[]
  /** Number of rows that failed validation, including ones without a readable id. */
  rejectedCount: number
}

/**
 * Validate a list of rows. Invalid rows are excluded from `valid` (with a single
 * grouped warning) so one corrupt record cannot take down the whole sync pass, and
 * their ids are reported in `rejectedIds`.
 */
export function parseRowsDetailed<T extends z.ZodTypeAny>(
  schema: T,
  rows: unknown[],
  label: string,
): ParsedRows<z.infer<T>> {
  const valid: z.infer<T>[] = []
  const rejectedIds: string[] = []
  let rejectedCount = 0
  let firstError: string | undefined
  for (const row of rows) {
    const res = schema.safeParse(row)
    if (res.success) {
      valid.push(res.data)
      continue
    }
    rejectedCount += 1
    firstError ??= res.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    const id = (row as { id?: unknown } | null)?.id
    if (typeof id === 'string') rejectedIds.push(id)
  }
  if (rejectedCount > 0) {
    console.warn(`[sync] dropped ${rejectedCount} invalid ${label} row(s): ${firstError}`)
  }
  return { valid, rejectedIds, rejectedCount }
}

/** Validate a list of rows, dropping invalid ones. See parseRowsDetailed. */
export function parseRows<T extends z.ZodTypeAny>(
  schema: T,
  rows: unknown[],
  label: string,
): z.infer<T>[] {
  return parseRowsDetailed(schema, rows, label).valid
}

/** Validate a single optional row; returns null when absent or invalid. */
export function parseRow<T extends z.ZodTypeAny>(
  schema: T,
  row: unknown,
  label: string,
): z.infer<T> | null {
  if (row === null || row === undefined) return null
  const res = schema.safeParse(row)
  if (res.success) return res.data
  console.warn(`[sync] invalid ${label} row ignored:`, res.error.issues)
  return null
}

/** Guard for anything that takes a Supabase auth user id. */
export function isValidUserId(userId: unknown): userId is string {
  return uuidSchema.safeParse(userId).success
}
