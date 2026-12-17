// ─────────────────────────────────────────────────────────────────────────────
// Statistics & session-history pull from Supabase.
// daily_statistics / pomodoro_sessions are written server-side (triggers +
// append-only session inserts); on sign-in we hydrate the local store from
// them so Today / Analytics / Goals / Achievements / Session History show the
// same data on every device.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '@/integrations/supabase/client'
import type { DailyStats, SessionHistoryItem } from '@/app/domain/stats/stats.types'
import { computeStreak, todayIso } from '@/app/domain/stats/stats.rules'
import { dbDailyStatsRowSchema, dbSessionRowSchema, parseRows } from './schemas'

export interface PulledStats {
  dailyHistory: DailyStats[]
  sessionHistory: SessionHistoryItem[]
  totalSessions: number
  streak: number
  todaySessions: number
}

interface DbDailyRow {
  date: string
  focus_minutes: number
  completed_sessions: number
}

interface DbSessionRow {
  id: string
  task_id: string | null
  session_type: 'focus' | 'short_break' | 'long_break'
  duration_seconds: number
  started_at: string
  ended_at: string | null
}

function toMode(t: DbSessionRow['session_type']): SessionHistoryItem['mode'] {
  if (t === 'focus') return 'pomodoro'
  return t === 'short_break' ? 'shortBreak' : 'longBreak'
}

export async function pullStats(userId: string): Promise<PulledStats> {
  const [dailyRes, sessionsRes] = await Promise.all([
    supabase
      .from('daily_statistics')
      .select('date, focus_minutes, completed_sessions')
      .eq('user_id', userId)
      .order('date', { ascending: false }),
    supabase
      .from('pomodoro_sessions')
      .select('id, task_id, session_type, duration_seconds, started_at, ended_at')
      .eq('user_id', userId)
      .eq('completed', true)
      .order('started_at', { ascending: false })
      .limit(100),
  ])
  if (dailyRes.error) throw dailyRes.error
  if (sessionsRes.error) throw sessionsRes.error

  const dailyRows = parseRows(
    dbDailyStatsRowSchema,
    dailyRes.data ?? [],
    'daily_statistics',
  ) as unknown as DbDailyRow[]
  const dailyHistory: DailyStats[] = dailyRows.map((r) => ({
    date: r.date,
    sessions: r.completed_sessions ?? 0,
    focusMinutes: r.focus_minutes ?? 0,
  }))

  const sessionRows = parseRows(
    dbSessionRowSchema,
    sessionsRes.data ?? [],
    'pomodoro_session',
  ) as unknown as DbSessionRow[]
  const sessionHistory: SessionHistoryItem[] = sessionRows.map((r) => ({
    id: r.id,
    taskId: r.task_id,
    taskTitle: null,
    mode: toMode(r.session_type),
    duration: Math.max(1, Math.round(r.duration_seconds / 60)),
    completedAt: r.ended_at ?? r.started_at,
  }))

  const totalSessions = dailyHistory.reduce((s, d) => s + d.sessions, 0)
  const today = todayIso()
  const todaySessions = dailyHistory.find((d) => d.date === today)?.sessions ?? 0

  return {
    dailyHistory,
    sessionHistory,
    totalSessions,
    streak: computeStreak(dailyHistory, 0),
    todaySessions,
  }
}
