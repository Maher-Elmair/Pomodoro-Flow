import { useRef, useState } from 'react'
import { ArrowRightLeft, X } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog'
import { broadcastTimer } from '../../stores/slices/timerSlice'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'
import { Button } from '../ui/button'
import { playUiSound } from '../../lib/sounds'
import { useStore } from '../../stores/useStore'
import { truncateText } from './taskUi'

const TITLE_MAX = 40

/**
 * Shown when the user picks a different task while a pomodoro session is
 * already in progress on another task. Prevents accidental loss of session
 * context — the user must explicitly decide what to do with the running timer.
 */
export function TaskSwitchConfirmModal() {
  const pendingTaskSwitch = useStore((s) => s.pendingTaskSwitch)
  const setPendingTaskSwitch = useStore((s) => s.setPendingTaskSwitch)
  const tasks = useStore((s) => s.tasks)
  const activeTaskId = useStore((s) => s.activeTaskId)
  const isRunning = useStore((s) => s.isRunning)
  const setIsRunning = useStore((s) => s.setIsRunning)
  const resetTimer = useStore((s) => s.resetTimer)
  const primaryRef = useRef<HTMLButtonElement>(null)

  const open = !!pendingTaskSwitch
  const fromTitle = tasks.find((t) => t.id === activeTaskId)?.title ?? 'a task'
  const toTitle = tasks.find((t) => t.id === pendingTaskSwitch)?.title ?? 'another task'

  // Keep the last names while the dialog plays its close animation. Without
  // this, `pendingTaskSwitch` becomes null and the text flips to the fallbacks.
  const [shown, setShown] = useState({ from: fromTitle, to: toTitle })
  if (open && (shown.from !== fromTitle || shown.to !== toTitle)) {
    setShown({ from: fromTitle, to: toTitle })
  }

  const clear = () => {
    playUiSound('reset')
    setPendingTaskSwitch(null)
  }

  const switchTo = (id: string) => {
    playUiSound('tabSwitch')
    // Commit the switch without re-triggering the guard.
    useStore.setState({ activeTaskId: id, pendingTaskSwitch: null })
    broadcastTimer(useStore.getState() as never)
  }

  const handleSwitchKeepTimer = () => {
    if (!pendingTaskSwitch) return
    switchTo(pendingTaskSwitch)
  }

  const handleStopAndSwitch = () => {
    if (!pendingTaskSwitch) return
    if (isRunning) setIsRunning(false)
    resetTimer()
    switchTo(pendingTaskSwitch)
  }

  return (
    // onOpenChange covers Esc and clicking the overlay.
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) clear()
      }}
    >
      <DialogContent
        // Hides the built-in close button from ui/dialog.tsx; we render our own below.
        className="max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-md gap-0 overflow-y-auto p-0 [&>button:last-child]:hidden"
        // Focus the primary action instead of the X so the tooltip doesn't show on open.
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          primaryRef.current?.focus()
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
                onClick={clear}
                className="text-muted-foreground absolute top-3 right-3 size-8 rounded-full"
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
        <div className="flex items-start gap-3 px-4 pt-5 pb-4 sm:px-6">
          <div className="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-lg">
            <ArrowRightLeft className="size-5" />
          </div>
          <div className="min-w-0 pr-8">
            <DialogTitle className="text-base leading-tight font-semibold sm:text-lg">
              Switch task mid-session?
            </DialogTitle>
            <DialogDescription className="text-muted-foreground mt-1 text-sm">
              A focus session is running. Choose what happens to the timer.
            </DialogDescription>
          </div>
        </div>

        {/* From → To */}
        <div className="px-4 pb-5 sm:px-6">
          <dl className="border-border bg-muted/30 divide-border divide-y rounded-lg border text-sm">
            <div className="flex items-baseline gap-3 px-3 py-2.5">
              <dt className="text-muted-foreground w-10 shrink-0 text-[11px] font-medium tracking-wide uppercase">
                From
              </dt>
              <dd title={shown.from} className="text-foreground min-w-0 font-medium wrap-anywhere">
                {truncateText(shown.from, TITLE_MAX)}
              </dd>
            </div>
            <div className="flex items-baseline gap-3 px-3 py-2.5">
              <dt className="text-primary w-10 shrink-0 text-[11px] font-medium tracking-wide uppercase">
                To
              </dt>
              <dd title={shown.to} className="text-foreground min-w-0 font-medium wrap-anywhere">
                {truncateText(shown.to, TITLE_MAX)}
              </dd>
            </div>
          </dl>
        </div>

        {/* Footer */}
        <div className="border-border bg-muted/30 flex flex-col-reverse gap-2 border-t px-4 py-3 sm:flex-row sm:items-center sm:px-6">
          <Button variant="ghost" onClick={clear} className="sm:mr-auto">
            Cancel
          </Button>
          <Button variant="outline" onClick={handleStopAndSwitch}>
            Reset timer &amp; switch
          </Button>
          <Button ref={primaryRef} onClick={handleSwitchKeepTimer}>
            Keep timer &amp; switch
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
