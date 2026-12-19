import { memo, useEffect, useRef } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { ChevronUp, ChevronDown } from 'lucide-react'
import { motion } from 'motion/react'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { playUiSound } from '../../lib/sounds'
import type { TaskPriority, TaskCategory } from '../../stores/useStore'
import { CategoryLabel } from './CategoryLabel'
import { Tag } from 'lucide-react'
import { taskSchema, CATEGORY_META, TASK_CATEGORIES, type TaskFormValues } from './taskUi'
import { useAuthStore } from '../../stores/auth/authStore'

interface AddTaskFormProps {
  onAdd: (
    title: string,
    priority: TaskPriority,
    estimated: number,
    description?: string,
    category?: TaskCategory | null,
  ) => void
  onCancel: () => void
  pomodoroDuration: number
}

const EMPTY_DRAFT: TaskFormValues = {
  title: '',
  description: '',
  priority: 'medium',
  category: null,
  estimatedPomodoros: 2,
  status: 'pending',
}

/**
 * Sounds used by this form. Only 'hover', 'tabSwitch' and 'reset' are known
 * to exist in ../../lib/sounds, so those are used. Swap in other names from
 * the `SoundName` union if you want more variety.
 * (The sound for opening the form lives in TaskManager's "Add task" button.)
 */
const SOUND = {
  tap: 'tabSwitch', // select open/change, pomodoro +/-
  add: 'tabSwitch', // task added successfully
  cancel: 'reset', // cancel
} as const

/** Read a stored draft; invalid or corrupt drafts are discarded safely. */
function readDraft(key: string): Partial<TaskFormValues> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return {}
    const parsed = taskSchema.partial().safeParse(JSON.parse(raw))
    if (!parsed.success) {
      localStorage.removeItem(key)
      return {}
    }
    return parsed.data
  } catch {
    return {}
  }
}

function AddTaskFormImpl({ onAdd, onCancel, pomodoroDuration }: AddTaskFormProps) {
  // Draft is kept per account (or guest) so another user never sees it.
  const userId = useAuthStore((s) => s.user?.id ?? 'guest')
  const draftKey = `focusflow-task-draft:${userId}`
  const {
    register,
    handleSubmit,
    setValue,
    control,
    formState: { errors },
    reset,
  } = useForm<TaskFormValues>({
    resolver: zodResolver(taskSchema),
    defaultValues: { ...EMPTY_DRAFT, ...readDraft(draftKey) },
  })

  // useWatch is compiler-friendly (unlike watch()), and re-renders on every change.
  const values = useWatch({ control })

  // Save the latest full form state on every change (single entry, not a log).
  useEffect(() => {
    try {
      const isEmpty =
        !values.title &&
        !values.description &&
        values.priority === EMPTY_DRAFT.priority &&
        values.estimatedPomodoros === EMPTY_DRAFT.estimatedPomodoros &&
        !values.category
      if (isEmpty) localStorage.removeItem(draftKey)
      else localStorage.setItem(draftKey, JSON.stringify(values))
    } catch {
      /* storage full / disabled — draft is best-effort */
    }
  }, [values, draftKey])

  const estimated = values.estimatedPomodoros ?? EMPTY_DRAFT.estimatedPomodoros
  const priority = values.priority ?? EMPTY_DRAFT.priority
  const category = values.category ?? null
  const calculatedMins = estimated * pomodoroDuration

  // Close when the user presses anywhere outside the form. Clicks inside
  // Radix popovers (e.g. the priority Select) are portalled, so ignore them.
  const formRef = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null
      if (!t || formRef.current?.contains(t)) return
      if (t.closest('[data-radix-popper-content-wrapper],[role="listbox"],[role="dialog"]')) return
      onCancel()
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [onCancel])

  const onSubmit = (data: TaskFormValues) => {
    const result = taskSchema.safeParse(data)
    if (!result.success) return
    try {
      onAdd(
        result.data.title,
        result.data.priority,
        result.data.estimatedPomodoros,
        result.data.description,
        result.data.category ?? null,
      )
    } catch (e) {
      console.error('[tasks] add failed — draft kept', e)
      return
    }
    playUiSound(SOUND.add)
    // Only after a successful add: clear the draft and reset the form.
    try {
      localStorage.removeItem(draftKey)
    } catch {
      /* ignore */
    }
    reset(EMPTY_DRAFT)
  }

  return (
    <motion.div
      className="w-full min-w-0 max-w-full"
      initial={{ opacity: 0, y: -6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.18 }}
    >
      <form
        ref={formRef}
        onSubmit={handleSubmit(onSubmit)}
        className="relative w-full min-w-0 max-w-full rounded-xl border border-primary/25 bg-card p-4 space-y-3 shadow-sm"
      >
        <div>
          <Input
            autoFocus
            maxLength={300}
            placeholder="What are you working on?"
            className={`border-0 bg-secondary px-3 py-2 ${errors.title ? 'ring-1 ring-destructive' : ''}`}
            {...register('title')}
          />
          {errors.title && (
            <p className="mt-1 text-destructive" style={{ fontSize: '0.7rem' }}>
              {errors.title.message}
            </p>
          )}
        </div>
        <Input
          maxLength={2000}
          placeholder="Description (optional)"
          className="border-0 bg-secondary px-3 py-2"
          {...register('description')}
        />
        {errors.description && (
          <p className="text-destructive" style={{ fontSize: '0.7rem' }}>
            {errors.description.message}
          </p>
        )}

        {/*
          Small screens: 2-column grid (selects side by side, always shrinkable),
          then a wrapping row for the picker + buttons.
          sm+ screens: `sm:contents` flattens everything into the original
          single flex row, so the desktop look is unchanged.
        */}
        <div className="grid grid-cols-2 gap-2 min-w-0 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
          <Select
            value={priority}
            onValueChange={(v) => {
              playUiSound(SOUND.tap)
              setValue('priority', v as TaskPriority, { shouldDirty: true })
            }}
            onOpenChange={(open) => open && playUiSound(SOUND.tap)}
          >
            <SelectTrigger
              className="h-8 w-full min-w-0 border-0 bg-secondary sm:w-32"
              style={{ fontSize: '0.8rem' }}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="high">
                <span className="inline-flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-red-500" />
                  High
                </span>
              </SelectItem>
              <SelectItem value="medium">
                <span className="inline-flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-amber-500" />
                  Medium
                </span>
              </SelectItem>
              <SelectItem value="low">
                <span className="inline-flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-green-500" />
                  Low
                </span>
              </SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={category ?? 'none'}
            onValueChange={(v) => {
              playUiSound(SOUND.tap)
              setValue('category', v === 'none' ? null : (v as TaskCategory), {
                shouldDirty: true,
              })
            }}
            onOpenChange={(open) => open && playUiSound(SOUND.tap)}
          >
            <SelectTrigger
              className="h-8 w-full min-w-0 border-0 bg-secondary sm:w-36"
              style={{ fontSize: '0.8rem' }}
            >
              <SelectValue placeholder="Category" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">
                <span className="flex items-center gap-2">
                  <Tag className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
                  No category
                </span>
              </SelectItem>
              {TASK_CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>
                  <CategoryLabel category={c} label={CATEGORY_META[c].label} />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Picker + actions row */}
          <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-2 sm:contents">
            {/* Pomodoro picker with calculated time */}
            <div className="flex min-w-0 max-w-full items-center gap-1 rounded-lg bg-secondary px-2 py-1.5">
              <button
                type="button"
                onClick={() => {
                  playUiSound(SOUND.tap)
                  setValue('estimatedPomodoros', Math.max(1, estimated - 1), { shouldDirty: true })
                }}
                className="text-muted-foreground hover:text-foreground"
                aria-label="Decrease pomodoros"
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
              <span
                className="w-5 text-center tabular-nums text-foreground"
                style={{ fontSize: '0.8rem', fontWeight: 600 }}
              >
                {estimated}
              </span>
              <button
                type="button"
                onClick={() => {
                  playUiSound(SOUND.tap)
                  setValue('estimatedPomodoros', Math.min(20, estimated + 1), {
                    shouldDirty: true,
                  })
                }}
                className="text-muted-foreground hover:text-foreground"
                aria-label="Increase pomodoros"
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
              <span
                className="ml-1 min-w-0 truncate whitespace-nowrap text-muted-foreground"
                style={{ fontSize: '0.75rem' }}
              >
                = {calculatedMins}min
              </span>
            </div>

            {/* flex-1 + min width: sits next to the picker when there is room,
                otherwise wraps to its own full-width row. Never overflows. */}
            <div className="flex min-w-0 max-w-full flex-1 basis-32 justify-end gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  playUiSound(SOUND.cancel)
                  onCancel()
                }}
                className="h-8 min-w-0 flex-1 px-2 sm:flex-none sm:px-3"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                className="h-8 min-w-0 flex-1 px-2 sm:flex-none sm:px-4"
              >
                Add
              </Button>
            </div>
          </div>
        </div>
      </form>
    </motion.div>
  )
}

export const AddTaskForm = memo(AddTaskFormImpl)
