import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clock,
  Cloud,
  GitMerge,
  HardDrive,
  Trash2,
} from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../ui/dialog'
import { Button } from '../ui/button'
import {
  setMigrationHandler,
  type MigrationChoice,
  type MigrationPreview,
} from '../../lib/cloud/sync'
import { useAuthSession } from '../../hooks/useAuthSession'

interface PendingRequest {
  preview: MigrationPreview
  resolve: (c: MigrationChoice) => void
}

type Source = NonNullable<MigrationPreview['source']>

const BUTTON = {
  merge: 'bg-primary text-primary-foreground hover:bg-primary/90',
  cloud: 'bg-red-600 text-white hover:bg-red-700',
  cancel: 'bg-foreground text-background hover:bg-foreground/90',
} as const

// Wording depends on where the data came from: a guest, or another account whose data
// the user chose to keep on this device when signing out of it.
const COPY: Record<
  Source,
  {
    title: string
    description: string
    options: ReadonlyArray<{
      value: MigrationChoice
      icon: typeof GitMerge
      title: string
      description: string
      action: string
    }>
    removeNote: string
  }
> = {
  guest: {
    title: 'Data found on this device',
    description: 'You saved this data as a guest. What should we do with it?',
    options: [
      {
        value: 'merge',
        icon: GitMerge,
        title: 'Import into this account',
        description: 'Keep both. Nothing is deleted from the cloud.',
        action: 'Import data',
      },
      {
        value: 'cloud',
        icon: Trash2,
        title: "Don't import",
        description: 'Discard guest data and use your account data.',
        action: 'Discard guest data',
      },
      {
        value: 'cancel',
        icon: Clock,
        title: 'Not now',
        description: 'Keep it on this device and pause sync for now.',
        action: 'Decide later',
      },
    ],
    removeNote: 'The guest data on this device will be removed.',
  },
  'other-account': {
    title: 'Data from another account',
    description:
      'This device still holds data you kept when you signed out of a different account. What should we do with it?',
    options: [
      {
        value: 'merge',
        icon: GitMerge,
        title: 'Import into this account',
        description: 'Adds copies of this data to the account you just signed in to.',
        action: 'Import data',
      },
      {
        value: 'cloud',
        icon: Trash2,
        title: 'Remove from this device',
        description: "It stays in the other account's cloud and comes back when you sign in to it.",
        action: 'Remove from this device',
      },
      {
        value: 'cancel',
        icon: Clock,
        title: 'Not now',
        description: 'Keep it on this device and pause sync for now.',
        action: 'Decide later',
      },
    ],
    removeNote: "It is removed from this device only. The other account's cloud is not touched.",
  },
}

/**
 * Shown before a guest's local rows are merged into a signed-in account.
 * The dialog can't be dismissed: the user has to pick an option and confirm it.
 */
export function MigrationDialog() {
  const [pending, setPending] = useState<PendingRequest | null>(null)
  const [selected, setSelected] = useState<MigrationChoice>('merge')
  const pendingRef = useRef<PendingRequest | null>(null)
  const { user } = useAuthSession()

  useEffect(() => {
    setMigrationHandler(
      (preview) =>
        new Promise<MigrationChoice>((resolve) => {
          const request = { preview, resolve }
          pendingRef.current = request
          setSelected('merge')
          setPending(request)
        }),
    )
    return () => {
      setMigrationHandler(null)
      // Never leave the sync pass waiting on a dialog that unmounted.
      pendingRef.current?.resolve('cancel')
      pendingRef.current = null
    }
  }, [])

  // Signed out while the prompt is open: nothing is left to import into. Close it
  // without touching any data (the sync pass treats this as "decide later").
  useEffect(() => {
    if (!user && pendingRef.current) {
      pendingRef.current.resolve('cancel')
      pendingRef.current = null
      setPending(null)
    }
  }, [user])

  const choose = (c: MigrationChoice) => {
    pendingRef.current?.resolve(c)
    pendingRef.current = null
    setPending(null)
  }

  const local = pending?.preview.local
  const stats = [
    { label: 'Tasks', value: local?.tasks ?? 0 },
    { label: 'Sessions', value: local?.sessions ?? 0 },
    ...(local?.quotes ? [{ label: 'Quotes', value: local.quotes }] : []),
  ]
  const source: Source = pending?.preview.source ?? 'guest'
  const copy = COPY[source]
  const unsent = source === 'other-account' ? (pending?.preview.unsentChanges ?? 0) : 0
  const current = copy.options.find((o) => o.value === selected) ?? copy.options[0]

  return (
    <Dialog open={!!pending}>
      <DialogContent
        // Hides the built-in X button (a direct child of the content).
        className="max-h-[90dvh] max-w-md gap-0 overflow-y-auto rounded-2xl p-0 [&>button]:hidden"
        onEscapeKeyDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader className="items-center border-b border-border bg-linear-to-b from-primary/10 to-transparent px-6 pb-5 pt-6 text-center sm:text-center">
          <div className="mb-3 flex items-center gap-3" aria-hidden>
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-background shadow-sm">
              <HardDrive className="h-5 w-5 text-foreground" />
            </span>
            <ArrowRight className="h-4 w-4 text-muted-foreground" />
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-sm">
              <Cloud className="h-5 w-5" />
            </span>
          </div>
          <DialogTitle className="text-lg">{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            {stats.map((s) => (
              <span
                key={s.label}
                className="rounded-full border border-border bg-background px-3 py-1 text-xs text-muted-foreground"
              >
                <b className="mr-1 tabular-nums text-foreground">{s.value}</b>
                {s.label}
              </span>
            ))}
          </div>
        </DialogHeader>

        <div className="space-y-4 p-5">
          <fieldset className="space-y-2">
            <legend className="sr-only">Choose what to do with the data on this device</legend>
            {copy.options.map(({ value, icon: Icon, title, description }) => {
              const active = selected === value
              const danger = value === 'cloud'
              return (
                <label
                  key={value}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring ${
                    !active
                      ? 'border-border hover:bg-secondary/50'
                      : danger
                        ? 'border-red-500 bg-red-500/5'
                        : 'border-primary bg-primary/5'
                  }`}
                >
                  <input
                    type="radio"
                    name="migration-choice"
                    className="sr-only"
                    checked={active}
                    onChange={() => setSelected(value)}
                  />
                  <Icon
                    className={`h-5 w-5 shrink-0 ${!active ? 'text-muted-foreground' : danger ? 'text-red-500' : 'text-primary'}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-foreground">{title}</span>
                    <span className="block text-xs text-muted-foreground">{description}</span>
                  </span>
                  <span
                    aria-hidden
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                      !active
                        ? 'border-border'
                        : danger
                          ? 'border-red-500 bg-red-500 text-white'
                          : 'border-primary bg-primary text-primary-foreground'
                    }`}
                  >
                    {active && <Check className="h-3 w-3" />}
                  </span>
                </label>
              )
            })}
          </fieldset>

          {selected === 'cloud' && (
            <p role="alert" className="flex gap-2 text-xs text-red-600 dark:text-red-400">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {copy.removeNote}
                {unsent > 0 &&
                  ` ${unsent} ${unsent === 1 ? 'change' : 'changes'} made after you signed out never reached that account and will be lost.`}
              </span>
            </p>
          )}

          <Button
            className={`h-11 w-full cursor-pointer font-semibold ${BUTTON[current.value as keyof typeof BUTTON]}`}
            onClick={() => choose(selected)}
          >
            {current.action}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
