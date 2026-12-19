import { useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from './ui/dialog'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip'
import { Button } from './ui/button'
import { useStore } from '../stores/useStore'
import { motion, useReducedMotion } from 'motion/react'
import { CheckCircle2, Coffee, Play, Trophy, X } from 'lucide-react'

import { truncateText } from './tasks/taskUi'

export function SessionCompletionModal() {
  const { completionModal, setCompletionModal, setMode, setIsRunning, settings, updateTask } =
    useStore(
      useShallow((s) => ({
        completionModal: s.completionModal,
        setCompletionModal: s.setCompletionModal,
        setMode: s.setMode,
        setIsRunning: s.setIsRunning,
        settings: s.settings,
        updateTask: s.updateTask,
      })),
    )
  const reduceMotion = useReducedMotion()
  const actionsRef = useRef<HTMLDivElement>(null)

  const isOpen = completionModal?.show ?? false
  const taskCompleted = completionModal?.taskCompleted ?? false
  const isLongBreak = completionModal?.nextMode === 'longBreak'
  const breakDuration = isLongBreak ? settings.longBreakDuration : settings.shortBreakDuration

  const title = taskCompleted ? 'Task complete!' : 'Great work!'
  const subtitle = taskCompleted ? 'You hit your estimated sessions' : 'Focus session complete'

  const handleClose = () => setCompletionModal(null)

  const handleStartBreak = () => {
    if (!completionModal) return
    setMode(completionModal.nextMode)
    setIsRunning(true)
    setCompletionModal(null)
  }

  const handleContinue = () => {
    setMode('pomodoro')
    setIsRunning(true)
    setCompletionModal(null)
  }

  const handleMarkDone = () => {
    if (completionModal?.taskId) {
      updateTask(completionModal.taskId, {
        status: 'completed',
        completedAt: new Date().toISOString(),
      })
    }
    setCompletionModal(null)
  }

  return (
    // onOpenChange covers the X button, Esc, and clicking the overlay.
    <Dialog open={isOpen} onOpenChange={(o) => !o && handleClose()}>
      <DialogContent
        // Hides the built-in close button from ui/dialog.tsx; we render our own below.
        className="border-border bg-card max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-md grid-cols-[minmax(0,1fr)] gap-0 overflow-x-hidden overflow-y-auto overscroll-contain p-0 sm:max-w-lg [&>button:last-child]:hidden"
        // Focus the first action instead of the X so the tooltip doesn't show on open.
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          actionsRef.current?.querySelector<HTMLElement>('button')?.focus()
        }}
      >
        <TooltipProvider delayDuration={200}>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close (Esc)"
                onClick={handleClose}
                className="text-muted-foreground absolute top-3 right-3 z-10 size-8 rounded-full"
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

        {/* Header */}
        <div
          className={`border-b px-4 py-5 text-center sm:px-6 ${
            taskCompleted
              ? 'border-emerald-500/20 bg-emerald-500/10'
              : 'border-primary/15 bg-primary/10'
          }`}
        >
          <motion.div
            initial={reduceMotion ? false : { scale: 0, rotate: -20 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 20 }}
            className={`mb-3 inline-flex size-14 items-center justify-center rounded-full ${
              taskCompleted ? 'bg-emerald-500/20' : 'bg-primary/15'
            }`}
          >
            {taskCompleted ? (
              <Trophy className="size-7 text-emerald-500" />
            ) : (
              <CheckCircle2 className="text-primary size-7" />
            )}
          </motion.div>
          <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.15 }}
          >
            <DialogTitle className="text-foreground truncate text-lg font-semibold">
              {title}
            </DialogTitle>
            <DialogDescription className="text-muted-foreground mt-0.5 truncate text-sm">
              {subtitle}
            </DialogDescription>
          </motion.div>
        </div>

        {/* Body.
            The padding is on this plain wrapper and only the inner element slides in. A transformed
            box counts toward the scroll area, so animating `y` on the last, padded box pushed the
            content 8px past the bottom and flashed a scrollbar until the animation ended.
            Here the 8px lands inside the wrapper's own bottom padding instead. */}
        <div className="px-4 py-5 sm:px-6">
          <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="space-y-4"
          >
            {completionModal?.taskTitle && (
              <div className="border-border bg-secondary/50 min-w-0 rounded-lg border px-4 py-3">
                <p className="text-muted-foreground text-xs">Task</p>
                <p
                  title={completionModal.taskTitle}
                  className="text-foreground mt-0.5 truncate text-sm font-medium"
                >
                  {truncateText(completionModal.taskTitle, 50)}
                </p>
              </div>
            )}

            {/* Stats */}
            <div className="grid grid-cols-2 gap-3">
              <div className="border-border bg-secondary/50 min-w-0 rounded-lg border px-3 py-2.5 text-center">
                <p className="text-foreground truncate font-mono text-xl font-semibold tabular-nums">
                  {completionModal?.duration ?? 25}
                </p>
                <p className="text-muted-foreground truncate text-[11px]">minutes focused</p>
              </div>
              <div className="border-border bg-secondary/50 min-w-0 rounded-lg border px-3 py-2.5 text-center">
                <p className="text-foreground truncate font-mono text-xl font-semibold tabular-nums">
                  {breakDuration}
                </p>
                <p className="text-muted-foreground truncate text-[11px]">min break</p>
              </div>
            </div>

            {/* Actions */}
            <div ref={actionsRef} className="flex flex-col gap-2">
              {taskCompleted && (
                <Button
                  onClick={handleMarkDone}
                  className="w-full min-w-0 gap-2 bg-emerald-500 text-white hover:bg-emerald-600"
                >
                  <CheckCircle2 className="size-4 shrink-0" />
                  <span className="min-w-0 truncate">Mark task as done</span>
                </Button>
              )}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Button
                  onClick={handleStartBreak}
                  variant={taskCompleted ? 'outline' : 'default'}
                  className="min-w-0 gap-2"
                >
                  <Coffee className="size-4 shrink-0" />
                  <span className="min-w-0 truncate">{isLongBreak ? 'Long' : 'Short'} break</span>
                </Button>
                <Button variant="outline" onClick={handleContinue} className="min-w-0 gap-2">
                  <Play className="size-4 shrink-0" />
                  <span className="min-w-0 truncate">Keep focusing</span>
                </Button>
              </div>
            </div>
          </motion.div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
