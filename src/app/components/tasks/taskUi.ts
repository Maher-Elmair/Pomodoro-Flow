import {
  Briefcase,
  GraduationCap,
  User,
  HeartPulse,
  Wallet,
  Home,
  ShoppingCart,
  Tag,
  type LucideIcon,
} from 'lucide-react'
import { z } from 'zod'
import type { Task, TaskPriority, TaskCategory } from '../../stores/useStore'
import { TASK_CATEGORIES } from '../../domain/tasks/task.types'

export { TASK_CATEGORIES }

export type TaskStatus = Task['status']

/* -------------------------------------------------------------------------- */
/*  Limits + schema (single source of truth for every form)                   */
/* -------------------------------------------------------------------------- */

export const TASK_LIMITS = {
  title: 300,
  description: 2000,
  notes: 4000,
  pomodoros: { min: 1, max: 20 },
} as const

/** Shared task-form contract used by both the add form and the edit sheet. */
export const taskSchema = z.object({
  // trim() so a title made only of spaces is rejected.
  title: z.string().trim().min(1, 'Title is required').max(TASK_LIMITS.title),
  description: z.string().max(TASK_LIMITS.description).optional(),
  notes: z.string().max(TASK_LIMITS.notes).optional(),
  priority: z.enum(['low', 'medium', 'high']),
  category: z.enum(TASK_CATEGORIES).nullable().optional(),
  estimatedPomodoros: z
    .number()
    .int()
    .min(TASK_LIMITS.pomodoros.min)
    .max(TASK_LIMITS.pomodoros.max),
  status: z.enum(['pending', 'active', 'completed', 'archived']),
})
export type TaskFormValues = z.infer<typeof taskSchema>

/* -------------------------------------------------------------------------- */
/*  Filters                                                                   */
/* -------------------------------------------------------------------------- */

export type FilterType = 'all' | 'active' | 'done' | 'archived'

// NOTE: the `active` filter shows pending tasks, hence its "Pending" label.
export const FILTER_LABELS: Record<FilterType, string> = {
  all: 'All',
  active: 'Pending',
  done: 'Done',
  archived: 'Archived',
}

/* -------------------------------------------------------------------------- */
/*  Status                                                                    */
/* -------------------------------------------------------------------------- */

export const STATUS_ORDER: readonly TaskStatus[] = ['pending', 'active', 'completed', 'archived']

export const STATUS_LABELS: Record<TaskStatus, string> = {
  pending: 'Pending',
  active: 'Active',
  completed: 'Completed',
  archived: 'Archived',
}

/**
 * Timestamp fields that must change when a task moves between statuses.
 * Use it everywhere a status is changed, so `completedAt` / `archivedAt`
 * stay consistent no matter which screen made the change.
 */
export function timestampsForStatus(
  prev: TaskStatus,
  next: TaskStatus,
): Partial<Pick<Task, 'completedAt' | 'archivedAt'>> {
  if (prev === next) return {}
  const now = new Date().toISOString()
  switch (next) {
    case 'completed':
      return { completedAt: now, archivedAt: undefined }
    case 'archived':
      return { archivedAt: now }
    default:
      return { completedAt: undefined, archivedAt: undefined }
  }
}

/* -------------------------------------------------------------------------- */
/*  Priority                                                                  */
/* -------------------------------------------------------------------------- */

export const PRIORITY_ORDER: readonly TaskPriority[] = ['high', 'medium', 'low']

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
}

export const PRIORITY_STYLES: Record<TaskPriority, { badge: string; dot: string }> = {
  high: { badge: 'bg-red-500/10 text-red-400 border-red-500/20', dot: 'bg-red-400' },
  medium: { badge: 'bg-amber-500/10 text-amber-400 border-amber-500/20', dot: 'bg-amber-400' },
  low: { badge: 'bg-green-500/10 text-green-400 border-green-500/20', dot: 'bg-green-400' },
}

/* -------------------------------------------------------------------------- */
/*  Category                                                                  */
/* -------------------------------------------------------------------------- */

interface CategoryMeta {
  label: string
  /** Chip colors (background, text, border). */
  badge: string
  icon: LucideIcon
  /** Text color class for the icon. */
  iconColor: string
}

/** Label, chip colors and icon for each category: one place to edit. */
export const CATEGORY_META: Record<TaskCategory, CategoryMeta> = {
  work: {
    label: 'Work',
    badge: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
    icon: Briefcase,
    iconColor: 'text-blue-400',
  },
  study: {
    label: 'Study',
    badge: 'bg-violet-500/10 text-violet-400 border-violet-500/20',
    icon: GraduationCap,
    iconColor: 'text-violet-400',
  },
  personal: {
    label: 'Personal',
    badge: 'bg-pink-500/10 text-pink-400 border-pink-500/20',
    icon: User,
    iconColor: 'text-pink-400',
  },
  health: {
    label: 'Health',
    badge: 'bg-teal-500/10 text-teal-400 border-teal-500/20',
    icon: HeartPulse,
    iconColor: 'text-teal-400',
  },
  finance: {
    label: 'Finance',
    badge: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
    icon: Wallet,
    iconColor: 'text-emerald-400',
  },
  home: {
    label: 'Home',
    badge: 'bg-orange-500/10 text-orange-400 border-orange-500/20',
    icon: Home,
    iconColor: 'text-orange-400',
  },
  shopping: {
    label: 'Shopping',
    badge: 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20',
    icon: ShoppingCart,
    iconColor: 'text-cyan-400',
  },
  other: {
    label: 'Other',
    badge: 'bg-muted text-muted-foreground border-border',
    icon: Tag,
    iconColor: 'text-muted-foreground',
  },
}

/* -------------------------------------------------------------------------- */
/*  Helpers                                                                   */
/* -------------------------------------------------------------------------- */

export function truncateText(text: string, max: number): string {
  const chars = Array.from(text)
  return chars.length > max ? chars.slice(0, max).join('').trimEnd() + '…' : text
}

/** @deprecated Unused since the move to dnd-kit. Delete if nothing imports it. */
export const DND_TYPE = 'TASK'
