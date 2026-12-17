import { useState } from 'react'
import { Check, HardDrive, Loader2, LogOut, Trash2, X } from 'lucide-react'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'
import { Button } from '../ui/button'
import type { SignOutChoice } from '../../lib/cloud/sync'

interface SignOutDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  // Which option is running right now (null = idle)
  busy: SignOutChoice | null
  // Removing needs a cloud copy to bring the data back from (Cloud Sync on)
  canRemove: boolean
  onConfirm: (choice: SignOutChoice) => void
}

const OPTIONS = [
  {
    value: 'keep',
    icon: HardDrive,
    title: 'Keep my data on this device',
    description:
      'Tasks, history, settings and quotes stay here. Anyone using this device can see them.',
  },
  {
    value: 'remove',
    icon: Trash2,
    title: 'Remove my data from this device',
    description: 'Clears this device only. Everything returns when you sign in again.',
  },
] as const

// Asked on every manual sign-out. Nothing here ever deletes data from the cloud.
export function SignOutDialog({
  open,
  onOpenChange,
  busy,
  canRemove,
  onConfirm,
}: SignOutDialogProps) {
  const [selected, setSelected] = useState<SignOutChoice>('keep')
  const [prevOpen, setPrevOpen] = useState(open)
  const working = busy !== null

  // Every time the dialog opens, start again from the safe option.
  if (prevOpen !== open) {
    setPrevOpen(open)
    if (open) setSelected('keep')
  }

  const choice: SignOutChoice = selected === 'remove' && !canRemove ? 'keep' : selected

  return (
    <Dialog open={open} onOpenChange={(next) => !working && onOpenChange(next)}>
      <DialogContent
        // Hides the built-in X button (a direct child of the content).
        className="max-h-[90dvh] gap-0 overflow-y-auto rounded-2xl p-0 outline-none sm:max-w-md [&>button]:hidden"
        // Focus the dialog itself, so the close tooltip doesn't pop up on open.
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          ;(e.currentTarget as HTMLElement).focus()
        }}
      >
        <DialogHeader className="flex-row items-start gap-3 space-y-0 border-b border-border bg-linear-to-br from-primary/10 to-transparent p-5 text-left">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <LogOut className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <DialogTitle className="text-lg">Sign out</DialogTitle>
            <DialogDescription className="text-xs">
              Your cloud data is never deleted by signing out.
            </DialogDescription>
          </div>
          <TooltipProvider delayDuration={200}>
            <Tooltip>
              <TooltipTrigger asChild>
                <DialogClose asChild>
                  <button
                    type="button"
                    disabled={working}
                    aria-label="Close (Esc)"
                    className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-secondary text-muted-foreground transition-all hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </DialogClose>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="z-100 flex items-center gap-2">
                <span>Close</span>
                <kbd className="rounded border border-border/60 bg-muted/20 px-1.5 py-0.5 font-mono text-[10px] leading-none">
                  Esc
                </kbd>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </DialogHeader>

        <div className="space-y-4 p-5">
          <fieldset disabled={working} className="space-y-2">
            <legend className="sr-only">What should happen to the data on this device?</legend>
            {OPTIONS.map(({ value, icon: Icon, title, description }) => {
              const active = choice === value
              const danger = value === 'remove'
              const locked = danger && !canRemove
              return (
                <label
                  key={value}
                  className={`flex items-center gap-3 rounded-xl border p-3 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring ${
                    locked || working ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
                  } ${!active ? 'border-border' : danger ? 'border-red-500 bg-red-500/5' : 'border-primary bg-primary/5'}`}
                >
                  <input
                    type="radio"
                    name="sign-out-choice"
                    className="sr-only"
                    checked={active}
                    disabled={locked}
                    onChange={() => setSelected(value)}
                  />
                  <span
                    className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${
                      danger
                        ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                        : 'bg-primary/10 text-primary'
                    }`}
                  >
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-foreground">{title}</span>
                    <span className="block text-xs text-muted-foreground">
                      {locked
                        ? 'Turn on Cloud Sync first: this device holds the only copy.'
                        : description}
                    </span>
                  </span>
                  <span
                    aria-hidden
                    className={`flex size-5 shrink-0 items-center justify-center rounded-full border ${
                      !active
                        ? 'border-border'
                        : danger
                          ? 'border-red-500 bg-red-500 text-white'
                          : 'border-primary bg-primary text-primary-foreground'
                    }`}
                  >
                    {active && <Check className="size-3" />}
                  </span>
                </label>
              )
            })}
          </fieldset>

          <div className="flex gap-2">
            <Button
              variant="outline"
              className="h-11 flex-1 cursor-pointer rounded-xl"
              disabled={working}
              onClick={() => onOpenChange(false)}
            >
              Stay signed in
            </Button>
            <Button
              className={`h-11 flex-1 cursor-pointer gap-2 rounded-xl font-semibold ${
                choice === 'remove' ? 'bg-red-600 text-white hover:bg-red-700' : ''
              }`}
              disabled={working}
              onClick={() => onConfirm(choice)}
            >
              {working ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <LogOut className="size-4" />
              )}
              {choice === 'remove' ? 'Remove and sign out' : 'Sign out'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
