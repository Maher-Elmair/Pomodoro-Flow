// ─────────────────────────────────────────────────────────────────────────────
// Tasks ↔ Supabase mapping + pull/push helpers.
// Conflict resolution: Last-Write-Wins on `updated_at` (server) vs
// `updatedAt` (local snapshot at op-enqueue time).
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '@/integrations/supabase/client'
import type { Database } from '@/integrations/supabase/types'
import type { Task, TaskPriority, TaskStatus } from '@/app/store/useStore'
import { isTaskCategory } from '../../domain/tasks/task.types'
import type { SyncOp } from './syncQueue'
import { dbTaskRowSchema, parseRows } from './schemas'

/** Parse a timestamp to epoch ms; unparsable values sort oldest. */
function msOf(v: string | null | undefined): number {
  if (!v) return 0
  const t = Date.parse(v)
  return Number.isNaN(t) ? 0 : t
}

type TaskUpdate = Database['public']['Tables']['tasks']['Update']

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(id: string): boolean {
  return UUID_RE.test(id)
}

export function newUuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  // RFC4122-ish fallback
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

// DB enum is { pending, in_progress, completed, archived }; local store uses
// `active` for the in-progress state. Map both directions.
type DbTaskStatus = 'pending' | 'in_progress' | 'completed' | 'archived'

function toDbStatus(s: TaskStatus): DbTaskStatus {
  return s === 'active' ? 'in_progress' : s
}
function fromDbStatus(s: DbTaskStatus): TaskStatus {
  return s === 'in_progress' ? 'active' : s
}

export interface DbTaskRow {
  id: string
  user_id: string
  title: string
  description: string | null
  status: DbTaskStatus
  priority: TaskPriority | 'urgent'
  category?: string | null
  estimated_pomodoros: number | null
  completed_pomodoros: number | null
  completed_at: string | null
  archived_at?: string | null
  notes?: string | null
  position: number | null
  created_at: string
  updated_at: string
}

// The DB enum has an extra `urgent` level the local model doesn't model;
// collapse it onto `high` rather than letting an unknown value reach the UI.
function fromDbPriority(p: DbTaskRow['priority']): TaskPriority {
  return p === 'urgent' ? 'high' : p
}

export function rowToTask(row: DbTaskRow): Task & { updatedAt: string } {
  return {
    id: row.id,
    title: row.title,
    description: row.description ?? undefined,
    notes: row.notes ?? undefined,
    priority: fromDbPriority(row.priority),
    category: isTaskCategory(row.category) ? row.category : null,
    status: fromDbStatus(row.status),
    estimatedPomodoros: row.estimated_pomodoros ?? 1,
    completedPomodoros: row.completed_pomodoros ?? 0,
    createdAt: row.created_at,
    completedAt: row.completed_at ?? undefined,
    archivedAt: row.archived_at ?? undefined,
    updatedAt: row.updated_at,
    position: row.position ?? undefined,
  }
}

export function taskToInsert(
  task: Task & { updatedAt?: string },
  userId: string,
  position: number,
) {
  return {
    id: task.id,
    user_id: userId,
    title: task.title,
    description: task.description ?? null,
    notes: task.notes ?? null,
    status: toDbStatus(task.status),
    priority: task.priority,
    category: isTaskCategory(task.category) ? task.category : null,
    estimated_pomodoros: task.estimatedPomodoros,
    completed_pomodoros: task.completedPomodoros,
    completed_at: task.completedAt ?? null,
    archived_at: task.archivedAt ?? null,
    position,
    created_at: task.createdAt,
    updated_at: task.updatedAt ?? new Date().toISOString(),
  }
}

export function taskToUpdate(
  payload: Partial<Task> & { updatedAt?: string; position?: number },
): TaskUpdate {
  const out: TaskUpdate = {}
  if (payload.title !== undefined) out.title = payload.title
  if (payload.description !== undefined) out.description = payload.description ?? null
  if (payload.notes !== undefined) out.notes = payload.notes || null
  if (payload.status !== undefined) out.status = toDbStatus(payload.status)
  if (payload.priority !== undefined) out.priority = payload.priority
  if (payload.category !== undefined)
    out.category = isTaskCategory(payload.category) ? payload.category : null
  if (payload.estimatedPomodoros !== undefined) out.estimated_pomodoros = payload.estimatedPomodoros
  if (payload.completedPomodoros !== undefined) out.completed_pomodoros = payload.completedPomodoros
  if (payload.completedAt !== undefined) out.completed_at = payload.completedAt ?? null
  if ('archivedAt' in payload) out.archived_at = payload.archivedAt ?? null
  if (payload.position !== undefined) out.position = payload.position
  out.updated_at = payload.updatedAt ?? new Date().toISOString()
  return out
}

// ── Pull (server → local) ────────────────────────────────────────────────────

export async function pullTasks(userId: string): Promise<(Task & { updatedAt: string })[]> {
  const PAGE = 1000
  const all: unknown[] = []
  let from = 0
  while (true) {
    const to = from + PAGE - 1
    const { data, error } = await supabase
      .from('tasks')
      .select('*')
      .eq('user_id', userId)
      .order('id', { ascending: true })
      .range(from, to)
    if (error) throw error
    const batch = data ?? []
    all.push(...batch)
    if (batch.length < PAGE) break
    from += PAGE
  }
  const rows = parseRows(dbTaskRowSchema, all, 'task')
  rows.sort((a, b) => {
    const ra = a as unknown as DbTaskRow
    const rb = b as unknown as DbTaskRow
    const pa = ra.position ?? 0
    const pb = rb.position ?? 0
    if (pa !== pb) return pa - pb
    return String(ra.id).localeCompare(String(rb.id))
  })
  return rows.map((row) => rowToTask(row as unknown as DbTaskRow))
}

// ── Push (apply a single queued op) ──────────────────────────────────────────

export async function pushTaskOp(userId: string, op: SyncOp): Promise<void> {
  if (op.entity !== 'task') return

  if (op.type === 'delete') {
    const { error } = await supabase
      .from('tasks')
      .delete()
      .eq('id', op.entityId)
      .eq('user_id', userId)
    if (error) throw error
    return
  }

  if (op.type === 'create') {
    const payload = op.payload as Task & { updatedAt?: string; position?: number }
    const row = taskToInsert(payload, userId, payload.position ?? 0)
    // upsert so a retried create doesn't fail with unique-violation
    const { error } = await supabase.from('tasks').upsert(row, {
      onConflict: 'id',
    })
    if (error) throw error
    return
  }

  // update — apply LWW: only overwrite if our clientUpdatedAt >= server updated_at
  const updates = taskToUpdate((op.payload ?? {}) as Partial<Task> & { updatedAt?: string })
  updates.updated_at = op.clientUpdatedAt

  const { data: existing, error: readErr } = await supabase
    .from('tasks')
    .select('updated_at')
    .eq('id', op.entityId)
    .eq('user_id', userId)
    .maybeSingle()
  if (readErr) throw readErr

  // Compare as epoch ms — string comparison breaks across timestamp formats
  // ('...+00:00' from Postgres vs '...Z' from toISOString()).
  if (existing && msOf(existing.updated_at) > msOf(op.clientUpdatedAt)) {
    // Server is newer — drop this op silently (LWW).
    return
  }

  const { error } = await supabase
    .from('tasks')
    .update(updates)
    .eq('id', op.entityId)
    .eq('user_id', userId)
  if (error) throw error
}
