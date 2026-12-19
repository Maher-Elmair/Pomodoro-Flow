import { useState } from 'react'
import { Minus, Plus, Tag, X } from 'lucide-react'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Button } from '../ui/button'
import { playUiSound } from '../../lib/sounds'
import { Textarea } from '../ui/textarea'
import { ScrollArea } from '../ui/scroll-area'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '../ui/sheet'
import { broadcastTimer } from '../../stores/slices/timerSlice'
import { useStore, type Task, type TaskPriority, type TaskCategory } from '../../stores/useStore'
import { CategoryLabel } from './CategoryLabel'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'
import {
  taskSchema,
  CATEGORY_META,
  TASK_CATEGORIES,
  TASK_LIMITS,
  PRIORITY_ORDER,
  PRIORITY_LABELS,
  PRIORITY_STYLES,
  STATUS_ORDER,
  STATUS_LABELS,
  timestampsForStatus,
  type TaskFormValues,
} from './taskUi'

const { min: MIN_POMODOROS, max: MAX_POMODOROS } = TASK_LIMITS.pomodoros

const labelClass = 'text-foreground text-[13px] font-medium'
const errorClass = 'text-destructive text-[11px]'
// Thin scrollbar = no arrow buttons (Chrome/Edge/Firefox). All fields share the same width and radius.
const fieldClass =
  'bg-secondary w-full rounded-md border-0 [scrollbar-width:thin] [scrollbar-color:var(--color-border)_transparent]'
// Single-line controls (selects, stepper) all share one height; textareas use it as their minimum.
const controlHeight = 'h-10 data-[size=default]:h-10'
const stepperBtnBase =
  'text-muted-foreground flex w-9 shrink-0 items-center justify-center min-[360px]:w-11 transition-colors outline-none focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-40'
const stepperMinusClass = `${stepperBtnBase} hover:bg-destructive/10 hover:text-destructive focus-visible:text-destructive`
const stepperPlusClass = `${stepperBtnBase} hover:bg-primary/10 hover:text-primary focus-visible:text-primary`

/** Error message (left) + live character counter (right) shown under a text field. */
function FieldHint({
  id,
  error,
  length,
  max,
}: {
  id: string
  error?: string
  length: number
  max: number
}) {
  const atLimit = length >= max
  const nearLimit = length >= max * 0.9
  return (
    <div id={id} className="flex min-h-4 items-start justify-between gap-3">
      <p className={`${errorClass} min-w-0 wrap-anywhere`}>{error}</p>
      <span
        className={`ml-auto shrink-0 text-[11px] tabular-nums ${
          atLimit
            ? 'text-destructive font-medium'
            : nearLimit
              ? 'text-amber-500'
              : 'text-muted-foreground'
        }`}
      >
        {length.toLocaleString('en-US')} / {max.toLocaleString('en-US')}
      </span>
      {atLimit && (
        <span role="status" className="sr-only">
          Character limit reached
        </span>
      )}
    </div>
  )
}

export function EditTaskSheet({ task, onClose }: { task: Task; onClose: () => void }) {
  const updateTask = useStore((s) => s.updateTask)
  const requestSetActiveTask = useStore((s) => s.requestSetActiveTask)
  const pomodoroDuration = useStore((s) => s.settings.pomodoroDuration)
  const activeTaskId = useStore((s) => s.activeTaskId)
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  // "Active" really means "this is the task the timer is on" (activeTaskId).
  // The stored `status` can go stale: picking another task in the list changes
  // activeTaskId but leaves the old task's status as 'active'. So the sheet
  // shows the real state instead of trusting the stored value.
  const isCurrentTask = task.id === activeTaskId
  const effectiveStatus: Task['status'] =
    task.status === 'active' && !isCurrentTask
      ? 'pending'
      : task.status === 'pending' && isCurrentTask
        ? 'active'
        : task.status

  const {
    register,
    handleSubmit,
    setValue,
    control,
    formState: { isDirty, errors },
  } = useForm<TaskFormValues>({
    resolver: zodResolver(taskSchema),
    defaultValues: {
      title: task.title,
      description: task.description ?? '',
      notes: task.notes ?? '',
      priority: task.priority,
      category: task.category ?? null,
      estimatedPomodoros: task.estimatedPomodoros,
      status: effectiveStatus,
    },
  })
  const [title, description, notes, estimated, priority, status, category] = useWatch({
    control,
    name: ['title', 'description', 'notes', 'estimatedPomodoros', 'priority', 'status', 'category'],
  })
  const calculatedMins = estimated * pomodoroDuration

  const setEstimate = (n: number) => {
    playUiSound('tabSwitch')
    setValue('estimatedPomodoros', Math.min(MAX_POMODOROS, Math.max(MIN_POMODOROS, n)), {
      shouldDirty: true,
    })
  }

  // Closing with unsaved edits asks first; Esc while asking goes back to editing.
  const requestClose = () => {
    playUiSound('reset')
    if (confirmDiscard) {
      setConfirmDiscard(false)
      return
    }
    if (isDirty) setConfirmDiscard(true)
    else onClose()
  }

  const onSubmit = (data: TaskFormValues) => {
    playUiSound('tabSwitch')
    updateTask(task.id, {
      title: data.title,
      description: data.description,
      // Empty string = explicitly cleared; must be sent so it syncs.
      notes: data.notes ?? '',
      priority: data.priority,
      category: data.category ?? null,
      estimatedPomodoros: data.estimatedPomodoros,
      status: data.status,
      // Keep completedAt / archivedAt in sync with the new status.
      ...timestampsForStatus(effectiveStatus, data.status),
    })
    // Choosing "Active" makes this the current focus task (same guard as
    // picking it from the list).
    if (data.status === 'active') {
      if (!isCurrentTask) requestSetActiveTask(task.id)
    } else if (isCurrentTask) {
      // "Active" is decided by activeTaskId, not by `status` alone. Moving the
      // current task to any other status must also release it, otherwise the
      // list and this sheet keep showing it as active.
      useStore.setState({ activeTaskId: null })
      broadcastTimer(useStore.getState() as never)
    }
    onClose()
  }

  return (
    // onOpenChange covers Esc and clicking the overlay.
    <Sheet open onOpenChange={(o) => !o && requestClose()}>
      <SheetContent
        side="right"
        // Hides the built-in close button from ui/sheet.tsx; we render our own in the header.
        className="h-dvh w-full max-w-full gap-0 p-0 outline-none sm:max-w-md [&>button:last-child]:hidden"
        // Move focus to the sheet itself (not the X, which would open its tooltip). Leaving
        // focus on the element that opened the sheet makes the browser warn about aria-hidden.
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          ;(e.currentTarget as HTMLElement | null)?.focus({ preventScroll: true })
        }}
      >
        <SheetHeader className="border-border shrink-0 border-b px-4 py-4 sm:px-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <SheetTitle className="text-base font-semibold">Edit task</SheetTitle>
              <SheetDescription className="sr-only">
                Update the task&apos;s details, estimate, category, and status.
              </SheetDescription>
              <p
                aria-live="polite"
                className="text-muted-foreground mt-1 flex h-4 items-center gap-1.5 text-xs"
              >
                {isDirty && (
                  <>
                    <span className="bg-primary inline-block size-1.5 rounded-full" />
                    Unsaved changes
                  </>
                )}
              </p>
            </div>

            <TooltipProvider delayDuration={200}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Close (Esc)"
                    onClick={requestClose}
                    className="text-muted-foreground -mt-1 -mr-1 size-8 shrink-0 rounded-full"
                  >
                    <X className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" className="flex items-center gap-2">
                  <span>Close</span>
                  <kbd className="border-border/60 bg-muted/20 rounded border px-1.5 py-0.5 font-mono text-[10px] leading-none">
                    Esc
                  </kbd>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        </SheetHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="flex min-h-0 flex-1 flex-col">
          <ScrollArea className="min-h-0 flex-1">
            <div className="min-w-0 space-y-4 px-4 py-5 sm:px-5">
              <div className="min-w-0 space-y-1.5">
                <label htmlFor="edit-title" className={labelClass}>
                  Title
                </label>
                <Textarea
                  id="edit-title"
                  {...register('title')}
                  rows={1}
                  maxLength={TASK_LIMITS.title}
                  aria-invalid={!!errors.title}
                  aria-describedby="edit-title-hint"
                  className={`${fieldClass} max-h-20 min-h-10 resize-none overflow-y-auto`}
                />
                <FieldHint
                  id="edit-title-hint"
                  error={errors.title?.message}
                  length={(title ?? '').length}
                  max={TASK_LIMITS.title}
                />
              </div>

              <div className="min-w-0 space-y-1.5">
                <label htmlFor="edit-description" className={labelClass}>
                  Description
                </label>
                <Textarea
                  id="edit-description"
                  rows={3}
                  {...register('description')}
                  maxLength={TASK_LIMITS.description}
                  placeholder="Add details about this task…"
                  aria-invalid={!!errors.description}
                  aria-describedby="edit-description-hint"
                  className={`${fieldClass} field-sizing-fixed max-h-32 min-h-20 resize-none overflow-y-auto`}
                />
                <FieldHint
                  id="edit-description-hint"
                  error={errors.description?.message}
                  length={(description ?? '').length}
                  max={TASK_LIMITS.description}
                />
              </div>

              <div className="min-w-0 space-y-1.5">
                <label htmlFor="edit-notes" className={labelClass}>
                  Notes
                </label>
                <Textarea
                  id="edit-notes"
                  rows={3}
                  {...register('notes')}
                  maxLength={TASK_LIMITS.notes}
                  placeholder="Notes, links, or reminders…"
                  aria-invalid={!!errors.notes}
                  aria-describedby="edit-notes-hint"
                  className={`${fieldClass} field-sizing-fixed max-h-32 min-h-20 resize-none overflow-y-auto`}
                />
                <FieldHint
                  id="edit-notes-hint"
                  error={errors.notes?.message}
                  length={(notes ?? '').length}
                  max={TASK_LIMITS.notes}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
                <div className="min-w-0 space-y-1.5">
                  <label htmlFor="edit-priority" className={labelClass}>
                    Priority
                  </label>
                  <Select
                    value={priority}
                    onValueChange={(v) => {
                      playUiSound('tabSwitch')
                      setValue('priority', v as TaskPriority, { shouldDirty: true })
                    }}
                  >
                    <SelectTrigger id="edit-priority" className={`${fieldClass} ${controlHeight}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PRIORITY_ORDER.map((p) => (
                        <SelectItem key={p} value={p}>
                          <span className="inline-flex items-center gap-2">
                            <span
                              aria-hidden
                              className={`size-2 rounded-full ${PRIORITY_STYLES[p].dot}`}
                            />
                            {PRIORITY_LABELS[p]}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="min-w-0 space-y-1.5">
                  <label htmlFor="edit-status" className={labelClass}>
                    Status
                  </label>
                  <Select
                    value={status}
                    onValueChange={(v) => {
                      playUiSound('tabSwitch')
                      setValue('status', v as Task['status'], { shouldDirty: true })
                    }}
                  >
                    <SelectTrigger id="edit-status" className={`${fieldClass} ${controlHeight}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {STATUS_ORDER.map((s) => (
                        <SelectItem key={s} value={s}>
                          {STATUS_LABELS[s]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="min-w-0 space-y-1.5">
                <label htmlFor="edit-category" className={labelClass}>
                  Category
                </label>
                <Select
                  value={category ?? 'none'}
                  onValueChange={(v) => {
                    playUiSound('tabSwitch')
                    setValue('category', v === 'none' ? null : (v as TaskCategory), {
                      shouldDirty: true,
                    })
                  }}
                >
                  <SelectTrigger id="edit-category" className={`${fieldClass} ${controlHeight}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">
                      <span className="flex items-center gap-2">
                        <Tag className="text-muted-foreground/60 h-3.5 w-3.5 shrink-0" />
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
              </div>

              {/* Estimate: [ − | 4 pomodoros · 100 min | + ] */}
              <div className="min-w-0 space-y-1.5">
                <span id="edit-estimate-label" className={`${labelClass} block`}>
                  Estimated pomodoros
                </span>

                {/* Focus ring lives on the whole group (same look as the other fields), not on each part */}
                <div className="bg-secondary divide-border/60 has-focus-visible:border-ring has-focus-visible:ring-ring/50 flex min-h-10 w-full items-stretch divide-x overflow-hidden rounded-md border border-transparent transition-shadow has-focus-visible:ring-[3px]">
                  <button
                    type="button"
                    aria-label="Decrease estimate"
                    disabled={estimated <= MIN_POMODOROS}
                    onClick={() => setEstimate(estimated - 1)}
                    className={stepperMinusClass}
                  >
                    <Minus className="size-4" />
                  </button>

                  <div
                    role="spinbutton"
                    tabIndex={0}
                    aria-labelledby="edit-estimate-label"
                    aria-valuemin={MIN_POMODOROS}
                    aria-valuemax={MAX_POMODOROS}
                    aria-valuenow={estimated}
                    aria-valuetext={`${estimated} ${estimated === 1 ? 'pomodoro' : 'pomodoros'}, ${calculatedMins} minutes`}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
                        e.preventDefault()
                        setEstimate(estimated + 1)
                      } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
                        e.preventDefault()
                        setEstimate(estimated - 1)
                      } else if (e.key === 'Home') {
                        e.preventDefault()
                        setEstimate(MIN_POMODOROS)
                      } else if (e.key === 'End') {
                        e.preventDefault()
                        setEstimate(MAX_POMODOROS)
                      }
                    }}
                    className="focus-visible:bg-accent/60 flex min-w-0 flex-1 flex-wrap items-center justify-center gap-x-1.5 gap-y-0 px-1 py-1 text-center text-xs leading-tight outline-none min-[360px]:text-sm"
                  >
                    <span className="whitespace-nowrap">
                      <span className="text-primary font-semibold tabular-nums">{estimated}</span>{' '}
                      <span className="text-foreground">
                        {estimated === 1 ? 'pomodoro' : 'pomodoros'}
                      </span>
                    </span>
                    <span className="text-muted-foreground whitespace-nowrap tabular-nums">
                      · {calculatedMins} min
                    </span>
                  </div>

                  <button
                    type="button"
                    aria-label="Increase estimate"
                    disabled={estimated >= MAX_POMODOROS}
                    onClick={() => setEstimate(estimated + 1)}
                    className={stepperPlusClass}
                  >
                    <Plus className="size-4" />
                  </button>
                </div>

                <p className="text-muted-foreground min-h-4 text-[11px] leading-snug wrap-break-word">
                  {MIN_POMODOROS}–{MAX_POMODOROS} pomodoros · {pomodoroDuration} min each
                </p>
              </div>
            </div>
          </ScrollArea>

          {/* Sticky footer */}
          <div className="border-border bg-muted/30 shrink-0 border-t px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
            {confirmDiscard ? (
              <div role="group" aria-label="Discard changes" className="space-y-2.5">
                <p className="text-foreground text-sm">Discard your unsaved changes?</p>
                <div className="flex gap-2.5">
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1"
                    autoFocus
                    onClick={() => {
                      playUiSound('tabSwitch')
                      setConfirmDiscard(false)
                    }}
                  >
                    Keep editing
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    className="flex-1"
                    onClick={() => {
                      playUiSound('reset')
                      onClose()
                    }}
                  >
                    Discard
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex gap-2.5">
                <Button type="submit" className="flex-1" disabled={!isDirty}>
                  {isDirty ? 'Save changes' : 'No changes'}
                </Button>
                <Button type="button" variant="outline" className="w-24" onClick={requestClose}>
                  Cancel
                </Button>
              </div>
            )}
          </div>
        </form>
      </SheetContent>
    </Sheet>
  )
}
