// ─────────────────────────────────────────────────────────────────────────────
// Backup file contract (export / import).
//
// Versioned on purpose: `exportVersion` lets future readers detect an older
// shape instead of silently breaking. Validation is strict enough to reject a
// corrupted or hand-edited file, lenient enough that optional fields added
// later do not invalidate old backups.
// ─────────────────────────────────────────────────────────────────────────────

import { z } from 'zod'

export const BACKUP_VERSION = 1
export const BACKUP_APP_ID = 'state-guardian-core'

const isoDate = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), { message: 'invalid timestamp' })

export const backupTaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().optional(),
  notes: z.string().optional(),
  priority: z.enum(['low', 'medium', 'high']),
  category: z.string().nullable().optional(),
  status: z.enum(['pending', 'active', 'completed', 'archived']),
  estimatedPomodoros: z.number(),
  completedPomodoros: z.number(),
  createdAt: isoDate,
  updatedAt: isoDate.optional(),
  completedAt: isoDate.optional(),
  archivedAt: isoDate.optional(),
})

export const backupDailyStatsSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sessions: z.number(),
  focusMinutes: z.number(),
})

export const backupSessionSchema = z.object({
  id: z.string(),
  taskId: z.string().nullable(),
  taskTitle: z.string().nullable(),
  mode: z.enum(['pomodoro', 'shortBreak', 'longBreak']),
  duration: z.number(),
  completedAt: isoDate,
})

export const backupSettingsSchema = z
  .object({
    pomodoroDuration: z.number(),
    shortBreakDuration: z.number(),
    longBreakDuration: z.number(),
    autoStartBreaks: z.boolean(),
    autoStartSessions: z.boolean(),
    notificationsEnabled: z.boolean(),
    soundEnabled: z.boolean(),
    uiSoundsEnabled: z.boolean(),
    hoverSoundsEnabled: z.boolean(),
    tooltipsEnabled: z.boolean(),
    headerPosition: z.enum(['top', 'left', 'right', 'bottom']),
    headerFloating: z.boolean(),
    requireTaskForSession: z.boolean(),
    theme: z.enum(['dark', 'light', 'system']),
    dailyGoal: z.number(),
    idleDetectionEnabled: z.boolean().optional(),
    idleTimeoutMinutes: z.number().optional(),
  })
  .partial()

export const backupGoalsSchema = z.object({
  daily: z.number().optional(),
  weekly: z.number().optional(),
  monthly: z.number().optional(),
})

export const backupAchievementSchema = z.object({
  id: z.string(),
  type: z.string(),
  title: z.string(),
  message: z.string().optional(),
  timestamp: z.union([z.number(), z.string()]).optional(),
  read: z.boolean().optional(),
})

const MAX_TASKS = 50000
const MAX_SESSIONS = 100000
const MAX_DAILY_HISTORY = 10000
const MAX_ACHIEVEMENTS = 10000

export const backupFileSchema = z.object({
  exportVersion: z.number().int().positive(),
  exportedAt: isoDate,
  app: z.string(),
  data: z.object({
    tasks: z
      .array(backupTaskSchema)
      .max(MAX_TASKS, { message: `Too many tasks in backup (max ${MAX_TASKS})` })
      .default([]),
    dailyHistory: z
      .array(backupDailyStatsSchema)
      .max(MAX_DAILY_HISTORY, {
        message: `Too many daily history entries (max ${MAX_DAILY_HISTORY})`,
      })
      .default([]),
    sessions: z
      .array(backupSessionSchema)
      .max(MAX_SESSIONS, { message: `Too many sessions in backup (max ${MAX_SESSIONS})` })
      .default([]),
    settings: backupSettingsSchema.default({}),
    goals: backupGoalsSchema.default({}),
    achievements: z
      .array(backupAchievementSchema)
      .max(MAX_ACHIEVEMENTS, {
        message: `Too many achievements in backup (max ${MAX_ACHIEVEMENTS})`,
      })
      .default([]),
  }),
})

export type BackupFile = z.infer<typeof backupFileSchema>
