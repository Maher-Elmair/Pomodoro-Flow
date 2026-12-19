import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '../ui/button'
import { playUiSound } from '../../lib/sounds'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { useStore } from '../../stores/useStore'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'

const TASKS_SECTION_ID = 'tasks-section'
const HIGHLIGHT_CLASS = 'tasks-section-highlight'
const HIGHLIGHT_MS = 2200
const FOCUS_DELAY_MS = 350

export function NoTaskWarningModal() {
  const { noTaskWarning, setNoTaskWarning, setIsRunning } = useStore(
    useShallow((s) => ({
      noTaskWarning: s.noTaskWarning,
      setNoTaskWarning: s.setNoTaskWarning,
      setIsRunning: s.setIsRunning,
    })),
  )
  const pickRef = useRef<HTMLButtonElement>(null)
  const timers = useRef<number[]>([])

  // Don't leave timers (or the highlight class) behind if we unmount early.
  useEffect(() => {
    const pending = timers.current
    return () => {
      pending.forEach((id) => window.clearTimeout(id))
      document.getElementById(TASKS_SECTION_ID)?.classList.remove(HIGHLIGHT_CLASS)
    }
  }, [])

  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms))
  }

  const handlePickTask = () => {
    playUiSound('tabSwitch')
    setNoTaskWarning(false)
    // Defer so the dialog can close before we scroll/focus.
    requestAnimationFrame(() => {
      const el = document.getElementById(TASKS_SECTION_ID)
      if (!el) return
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      el.classList.add(HIGHLIGHT_CLASS)
      later(() => el.classList.remove(HIGHLIGHT_CLASS), HIGHLIGHT_MS)
      // Try to focus the first interactive element inside (e.g. "Add task" button or input).
      later(() => {
        const focusable = el.querySelector<HTMLElement>(
          'input, button, [tabindex]:not([tabindex="-1"])',
        )
        focusable?.focus({ preventScroll: true })
      }, FOCUS_DELAY_MS)
    })
  }

  const handleStartAnyway = () => {
    playUiSound('tabSwitch')
    setNoTaskWarning(false)
    useStore.setState({ sessionInProgress: true })
    setIsRunning(true)
  }

  return (
    // onOpenChange handles: Esc and clicking the overlay (both just close, no side effects)
    <Dialog open={noTaskWarning} onOpenChange={setNoTaskWarning}>
      <DialogContent
        // Focus the primary button instead of the X, so the tooltip doesn't pop up on open.
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          pickRef.current?.focus()
        }}
        className="max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-sm gap-4 overflow-y-auto p-4 sm:p-6 [&>button:last-child]:hidden"
      >
        <TooltipProvider delayDuration={200}>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close (Esc)"
                onClick={() => {
                  playUiSound('reset')
                  setNoTaskWarning(false)
                }}
                className="text-muted-foreground absolute top-2 right-2 size-8 rounded-full sm:top-3 sm:right-3"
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

        <DialogHeader className="pr-8 text-left">
          <DialogTitle className="text-base sm:text-lg">Start without a task?</DialogTitle>
          <DialogDescription className="text-sm">
            You haven&apos;t selected an active task. Pick one from your list to track progress, or
            start a free focus session.
          </DialogDescription>
        </DialogHeader>

        {/* Mobile: stacked full-width buttons (primary on top). sm+: side by side. */}
        <DialogFooter className="gap-2 [&>button]:w-full sm:[&>button]:w-auto">
          <Button ref={pickRef} variant="outline" onClick={handlePickTask}>
            Pick a task
          </Button>
          <Button onClick={handleStartAnyway}>Start anyway</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
