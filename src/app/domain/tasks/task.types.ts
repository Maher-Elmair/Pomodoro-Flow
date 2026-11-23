export type TaskPriority = 'low' | 'medium' | 'high'
export type TaskStatus = 'pending' | 'active' | 'completed' | 'archived'

/** Fixed category list — "Other" stays last. */
export const TASK_CATEGORIES = [
  'work',
  'study',
  'personal',
  'health',
  'finance',
  'home',
  'shopping',
  'other',
] as const
export type TaskCategory = (typeof TASK_CATEGORIES)[number]

export function isTaskCategory(v: unknown): v is TaskCategory {
  return typeof v === 'string' && (TASK_CATEGORIES as readonly string[]).includes(v)
}

export interface Task {
  id: string
  title: string
  description?: string
  notes?: string
  priority: TaskPriority
  category?: TaskCategory | null
  status: TaskStatus
  estimatedPomodoros: number
  completedPomodoros: number
  createdAt: string
  updatedAt?: string
  completedAt?: string
  archivedAt?: string
  /** Server-defined display order (lower = earlier). */
  position?: number
}
