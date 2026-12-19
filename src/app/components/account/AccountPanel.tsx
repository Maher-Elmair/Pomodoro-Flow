import { useState, useEffect, useRef, type ComponentType, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { toast } from 'sonner'
import {
  AlertCircle,
  Apple,
  Check,
  CloudOff,
  CloudUpload,
  HardDrive,
  Loader2,
  ChevronRight,
  LogOut,
  Mail,
  Pencil,
  RefreshCw,
  Settings,
  User,
  X,
} from 'lucide-react'
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetDescription } from '../ui/sheet'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { ScrollArea } from '../ui/scroll-area'
import { Separator } from '../ui/separator'
import { Switch } from '../ui/switch'
import { useStore } from '../../stores/useStore'
import { useAuthSession } from '../../hooks/useAuthSession'
import { useSyncStatus } from '../../hooks/useSyncStatus'
import { useSupabaseHealth } from '../../hooks/useSupabaseHealth'
import { supabase } from '@/integrations/supabase/client'
import {
  stopSync,
  flushNow,
  getSyncStatus,
  setCloudSyncEnabled,
  setPendingSignOutChoice,
  isCloudSyncEnabled,
  type SignOutChoice,
} from '../../lib/cloud/sync'
import { SignOutDialog } from './SignOutDialog'
import { withTimeout, checkSupabaseHealth } from '../../lib/cloud/supabaseHealth'

const SERVICE_DOWN_MSG =
  "Couldn't reach the sign-in service. Please try again in a moment — your data stays saved on this device."

type OAuthProvider = 'google' | 'apple'
type Tone = 'neutral' | 'success' | 'info' | 'warning' | 'danger'

const DOTS: Record<Tone, string> = {
  neutral: 'bg-muted-foreground/50',
  success: 'bg-emerald-500',
  info: 'bg-blue-500',
  warning: 'bg-amber-500',
  danger: 'bg-red-500',
}

// Full class names, so Tailwind can detect them.
// Brand orange when all is well; other colours only for states that need attention.
const SWITCH_ON: Record<Tone, string> = {
  neutral: 'data-[state=checked]:bg-primary',
  success: 'data-[state=checked]:bg-primary',
  info: 'data-[state=checked]:bg-primary',
  warning: 'data-[state=checked]:bg-amber-500',
  danger: 'data-[state=checked]:bg-red-500',
}

const ICON_TONES: Record<Tone, string> = {
  neutral: 'bg-secondary text-muted-foreground',
  success: 'bg-primary/10 text-primary',
  info: 'bg-primary/10 text-primary',
  warning: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  danger: 'bg-red-500/10 text-red-600 dark:text-red-400',
}

// A cloud with a check inside: "everything is synced".
function CloudCheckIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
      <path d="m8.5 14 2 2 4-4" />
    </svg>
  )
}

function getLocalView(signedIn: boolean, syncOn: boolean, status: string, pending: number) {
  const view = (icon: ComponentType<{ className?: string }>, tone: Tone, text: string) => ({
    icon,
    tone,
    text,
  })
  if (!signedIn || !syncOn) return view(HardDrive, 'neutral', 'Saved on this device only')
  if (status === 'error') return view(AlertCircle, 'danger', 'Saved here, upload failed')
  if (status === 'syncing') return view(RefreshCw, 'info', 'Saving changes to the cloud')
  if (status === 'offline' || status === 'pending' || pending > 0)
    return view(
      HardDrive,
      'warning',
      pending > 0 ? `${pending} changes waiting to upload` : 'Waiting to upload',
    )
  if (status === 'synced') return view(HardDrive, 'success', 'Saved here and backed up')
  return view(HardDrive, 'neutral', 'Saved on this device')
}

const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e)

function timeAgo(ts: number | null): string {
  if (!ts) return 'never'
  const s = Math.floor((Date.now() - ts) / 1000)
  if (s < 5) return 'just now'
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

function getSyncView(status: string, pending: number, lastSyncedAt: number | null) {
  const suffix = pending > 0 ? ` · ${pending} pending` : ''
  const view = (
    icon: ComponentType<{ className?: string }>,
    tone: Tone,
    text: string,
    spin = false,
  ) => ({ icon, tone, text, spin })

  switch (status) {
    case 'syncing':
      return view(Loader2, 'info', `Syncing…${suffix}`, true)
    case 'pending':
      return view(CloudUpload, 'warning', `Waiting to sync${suffix}`)
    case 'synced':
      // Never show "Synced" while operations are still queued.
      return pending > 0
        ? view(CloudUpload, 'warning', `Waiting to sync${suffix}`)
        : view(CloudCheckIcon, 'success', `Synced · ${timeAgo(lastSyncedAt)}`)
    case 'offline':
      return view(
        CloudOff,
        'warning',
        `Offline · ${pending > 0 ? `${pending} saved locally` : 'changes saved locally'}`,
      )
    case 'error':
      return view(AlertCircle, 'danger', `Sync failed${suffix} · will retry`)
    case 'disabled':
      return view(CloudOff, 'neutral', 'Cloud Sync disabled')
    default:
      return view(RefreshCw, 'neutral', 'Idle')
  }
}

let ctx: AudioContext | null = null

// A short two-note chime made with the Web Audio API (no audio files needed).
function playTone(from: number, to: number) {
  try {
    ctx ??= new AudioContext()
    if (ctx.state === 'suspended') void ctx.resume()
    const t = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(from, t)
    osc.frequency.exponentialRampToValueAtTime(to, t + 0.09)
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(0.08, t + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14)
    osc.connect(gain).connect(ctx.destination)
    osc.start(t)
    osc.stop(t + 0.15)
  } catch {
    // Sound is optional: never break the UI if audio is unavailable.
  }
}

/** Plays a rising tone when a panel opens and a falling one when it closes. */
/**
 * Accepts only https URLs. The avatar address comes from the identity provider's profile
 * data, so anything else (javascript:, data:, plain http) is ignored rather than rendered.
 */
function toHttpsUrl(value: string | null): string | null {
  if (!value) return null
  try {
    return new URL(value).protocol === 'https:' ? value : null
  } catch {
    return null
  }
}

export function usePanelSound(open: boolean) {
  const wasOpen = useRef(open)
  useEffect(() => {
    if (wasOpen.current === open) return
    wasOpen.current = open
    if (open) playTone(520, 780)
    else playTone(660, 440)
  }, [open])
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 48 48" className="h-4 w-4" aria-hidden="true">
      <path
        fill="#FFC107"
        d="M43.6 20.5H42V20H24v8h11.3c-1.6 4.6-6 8-11.3 8a12 12 0 0 1 0-24c3 0 5.8 1.1 7.9 3l5.7-5.7A20 20 0 1 0 44 24c0-1.3-.1-2.3-.4-3.5z"
      />
      <path
        fill="#FF3D00"
        d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7A20 20 0 0 0 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.4-4.5 2.4-7.2 2.4-5.3 0-9.7-3.4-11.3-8.1l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.5H42V20H24v8h11.3a12 12 0 0 1-4.1 5.6l6.2 5.2C41 35.2 44 30 44 24c0-1.3-.1-2.3-.4-3.5z"
      />
    </svg>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </h3>
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
        {children}
      </div>
    </section>
  )
}

interface RowProps {
  icon: ReactNode
  iconClass?: string
  title: string
  detail: ReactNode
  action?: ReactNode
}

function Row({
  icon,
  iconClass = 'border border-border bg-background',
  title,
  detail,
  action,
}: RowProps) {
  return (
    <div className="flex min-h-16 items-center gap-3 px-3.5 py-3">
      <div
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconClass}`}
        aria-hidden
      >
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-foreground">{title}</p>
        <div className="mt-0.5 text-xs text-muted-foreground" aria-live="polite">
          {detail}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

function Avatar({ url, name, ring }: { url: string | null; name: string; ring: string }) {
  // Remember which URL failed, so a new URL gets a fresh attempt.
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const base = `h-14 w-14 shrink-0 rounded-full ring-2 ring-offset-2 ring-offset-background shadow-md ${ring}`

  if (url && url !== failedUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt=""
        referrerPolicy="no-referrer"
        className={`${base} object-cover`}
        onError={() => setFailedUrl(url)}
      />
    )
  }

  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || 'U'

  return (
    <div
      className={`${base} flex items-center justify-center bg-linear-to-br from-primary to-orange-600 text-lg font-bold text-white`}
    >
      {initials}
    </div>
  )
}

function CloseButton() {
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <SheetClose asChild>
            <button
              type="button"
              data-custom-close
              aria-label="Close (Esc)"
              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-secondary text-muted-foreground transition-all hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </SheetClose>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="z-100 flex items-center gap-2">
          <span>Close</span>
          <kbd className="rounded border border-border/60 bg-muted/20 px-1.5 py-0.5 font-mono text-[10px] leading-none">
            Esc
          </kbd>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

export function AccountPanel() {
  const { isAccountPanelOpen, setAccountPanelOpen, setSettingsOpen, userName, setUserName } =
    useStore(
      useShallow((s) => ({
        isAccountPanelOpen: s.isAccountPanelOpen,
        setAccountPanelOpen: s.setAccountPanelOpen,
        setSettingsOpen: s.setSettingsOpen,
        userName: s.userName,
        setUserName: s.setUserName,
      })),
    )
  const { user, loading } = useAuthSession()
  const { status, lastSyncedAt, pending } = useSyncStatus()
  const health = useSupabaseHealth()
  const serviceDown = health === 'unavailable'
  usePanelSound(isAccountPanelOpen)

  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(userName)
  const [signOutOpen, setSignOutOpen] = useState(false)
  const [signingOut, setSigningOut] = useState<SignOutChoice | null>(null)
  const [oauthLoading, setOauthLoading] = useState<OAuthProvider | null>(null)
  const [syncEnabled, setSyncEnabled] = useState(() => isCloudSyncEnabled())
  const [syncSaving, setSyncSaving] = useState(false)
  const [, setTick] = useState(0)

  // display_name is the name the user chose; it wins over the provider's name.
  const meta = user?.user_metadata
  const metaName = (meta?.display_name || meta?.full_name || meta?.name) as string | undefined
  const avatarUrl = toHttpsUrl((meta?.avatar_url || meta?.picture || null) as string | null)
  const provider = (user?.app_metadata?.provider as string | undefined) ?? 'email'
  const providerLabel = provider.charAt(0).toUpperCase() + provider.slice(1)

  // Runs only when the account name changes, so it can't undo a local rename.
  useEffect(() => {
    if (metaName) setUserName(metaName)
  }, [metaName, setUserName])

  // Keep "Synced · 2m ago" fresh while the panel is open.
  useEffect(() => {
    if (!isAccountPanelOpen) return
    const id = setInterval(() => setTick((t) => t + 1), 15_000)
    return () => clearInterval(id)
  }, [isAccountPanelOpen])

  const startEditing = () => {
    setDraft(userName)
    setEditing(true)
  }

  const saveName = async () => {
    const name = draft.trim()
    setEditing(false)
    if (!name || name === userName) return
    setUserName(name)
    if (!user) return
    try {
      const { error } = await supabase.auth.updateUser({ data: { display_name: name } })
      if (error) throw error
    } catch (e) {
      toast.error('Name saved on this device only', { description: errorMessage(e) })
    }
  }

  const handleOAuth = async (next: OAuthProvider) => {
    setOauthLoading(next)
    try {
      const { error } = await withTimeout(
        supabase.auth.signInWithOAuth({
          provider: next,
          options: { redirectTo: window.location.origin },
        }),
        8000,
        SERVICE_DOWN_MSG,
      )
      if (error) throw error
      // Keep the loading state: the browser is about to redirect.
    } catch (e) {
      void checkSupabaseHealth()
      toast.error('Sign-in failed', { description: errorMessage(e) })
      setOauthLoading(null)
    }
  }

  // `choice` comes from the sign-out dialog. Nothing here deletes anything from the cloud:
  // 'remove' only clears this device's copy, after the queued changes were uploaded.
  const handleSignOut = async (choice: SignOutChoice) => {
    setSigningOut(choice)
    try {
      // Upload what is still waiting (best effort, never blocks sign-out for long)
      await withTimeout(flushNow(), 6000, 'Upload timed out').catch(() => undefined)
      const waiting = getSyncStatus().pending
      if (choice === 'remove' && waiting > 0) {
        // Never clear a device whose newest changes are not in the cloud yet
        toast.error('Some changes have not uploaded yet', {
          description: `${waiting} change${waiting === 1 ? '' : 's'} still waiting. Try again when you are online, or keep your data on this device.`,
        })
        return
      }
      setPendingSignOutChoice(choice)
      stopSync()
      const { error } = await supabase.auth.signOut()
      if (error) throw error
      toast.success(
        choice === 'remove' ? 'Signed out · data removed from this device' : 'Signed out',
      )
      setSignOutOpen(false)
      setAccountPanelOpen(false)
    } catch (e) {
      setPendingSignOutChoice('keep')
      toast.error('Sign-out failed', { description: errorMessage(e) })
    } finally {
      setSigningOut(null)
    }
  }

  const handleSyncToggle = async (next: boolean) => {
    setSyncEnabled(next)
    setSyncSaving(true)
    try {
      await setCloudSyncEnabled(next, user?.id ?? null)
      toast.success(next ? 'Cloud Sync enabled' : 'Cloud Sync disabled — data stays on this device')
    } catch (e) {
      setSyncEnabled(!next)
      toast.error('Could not change sync setting', { description: errorMessage(e) })
    } finally {
      setSyncSaving(false)
    }
  }

  const sync = !user
    ? {
        icon: CloudOff,
        tone: 'neutral' as Tone,
        text: 'Sign in to sync across devices',
        spin: false,
      }
    : getSyncView(syncEnabled ? status : 'disabled', pending, lastSyncedAt)
  const local = getLocalView(!!user, syncEnabled, status, pending)

  const connection: { tone: Tone; label: string } = !user
    ? { tone: 'neutral', label: 'Guest' }
    : status === 'offline'
      ? { tone: 'warning', label: 'Offline' }
      : { tone: 'success', label: 'Connected' }

  return (
    <Sheet open={isAccountPanelOpen} onOpenChange={setAccountPanelOpen}>
      <SheetContent
        side="right"
        className="flex h-dvh w-full flex-col gap-0 p-0 sm:max-w-95 outline-none focus:outline-none focus-visible:outline-none focus-visible:ring-0 [&>button.absolute]:hidden"
        // Focus the panel itself, so the close tooltip doesn't pop up on open.
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          ;(e.currentTarget as HTMLElement).focus()
        }}
        // While renaming, Esc cancels the edit instead of closing the panel.
        onEscapeKeyDown={(e) => {
          if (!editing) return
          e.preventDefault()
          setEditing(false)
        }}
      >
        <SheetDescription className="sr-only">
          Manage your account, profile, and sign-in options.
        </SheetDescription>

        <header className="flex shrink-0 items-center justify-between border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <User className="h-4 w-4 text-primary" aria-hidden />
            <SheetTitle className="text-base font-semibold">Account</SheetTitle>
          </div>
          <CloseButton />
        </header>

        <ScrollArea className="min-h-0 flex-1 [&>[data-radix-scroll-area-viewport]>div]:block!">
          <div className="space-y-5 px-4 py-4">
            {/* Profile: same soft orange glow as the timer card */}
            <div className="relative overflow-hidden rounded-2xl border border-border bg-card">
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'radial-gradient(circle at 0% 0%, rgba(249,115,22,0.14) 0%, transparent 65%)',
                }}
                aria-hidden
              />
              <div className="relative flex items-center gap-4 p-4">
                <div className="relative shrink-0">
                  <Avatar url={avatarUrl} name={userName} ring="ring-primary/60" />
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-card ${DOTS[connection.tone]}`}
                    aria-hidden
                  />
                </div>
                <div className="min-w-0 flex-1">
                  {editing ? (
                    <div className="flex items-center gap-1.5">
                      <Input
                        autoFocus
                        aria-label="Display name"
                        value={draft}
                        maxLength={40}
                        className="h-8 font-semibold"
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.nativeEvent.isComposing) void saveName()
                        }}
                      />
                      <Button
                        size="icon"
                        className="h-8 w-8 shrink-0 cursor-pointer"
                        onClick={saveName}
                        aria-label="Save name"
                      >
                        <Check className="h-4 w-4" />
                      </Button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-base font-semibold tracking-tight text-foreground">
                        {userName}
                      </p>
                      <button
                        type="button"
                        onClick={startEditing}
                        aria-label="Edit display name"
                        className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                  <p className="truncate text-xs text-muted-foreground" title={user?.email}>
                    {user?.email ?? 'Local account'}
                  </p>
                </div>
              </div>

              <div className="relative flex items-center justify-between gap-2 border-t border-border bg-secondary/30 px-4 py-2.5 text-xs text-muted-foreground">
                <span className="flex min-w-0 items-center gap-2">
                  {loading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : !user ? (
                    <HardDrive className="h-3.5 w-3.5" />
                  ) : provider === 'google' ? (
                    <GoogleIcon />
                  ) : provider === 'apple' ? (
                    <Apple className="h-3.5 w-3.5" />
                  ) : (
                    <Mail className="h-3.5 w-3.5" />
                  )}
                  <span className="truncate">
                    {loading ? 'Loading…' : user ? `${providerLabel} account` : 'No account needed'}
                  </span>
                </span>
                {!loading && (
                  <span className="shrink-0 font-medium text-foreground">{connection.label}</span>
                )}
              </div>
            </div>

            {!user && !loading && (
              <div className="space-y-2">
                {(['google', 'apple'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    disabled={!!oauthLoading || serviceDown}
                    onClick={() => handleOAuth(p)}
                    className="group flex w-full cursor-pointer items-center gap-3 rounded-2xl border border-border bg-card p-2.5 text-left transition-colors hover:border-primary/50 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                  >
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                        p === 'google'
                          ? 'border border-border bg-white'
                          : 'bg-foreground text-background'
                      }`}
                    >
                      {p === 'google' ? <GoogleIcon /> : <Apple className="h-4.5 w-4.5" />}
                    </span>
                    <span className="flex-1 text-sm font-semibold text-foreground">
                      Continue with {p === 'google' ? 'Google' : 'Apple'}
                    </span>
                    {oauthLoading === p ? (
                      <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                    )}
                  </button>
                ))}
                <p className="px-1 text-xs text-muted-foreground">
                  {serviceDown
                    ? SERVICE_DOWN_MSG
                    : 'Sign in only if you want to sync between devices. Your local data stays safe.'}
                </p>
                {serviceDown && (
                  <Button
                    variant="link"
                    className="h-auto cursor-pointer px-1 text-xs"
                    onClick={() => void checkSupabaseHealth()}
                  >
                    Check again
                  </Button>
                )}
              </div>
            )}

            <Section title="Sync and storage">
              <Row
                icon={
                  <local.icon
                    className={`h-5 w-5 ${local.icon === RefreshCw ? 'animate-spin' : ''}`}
                  />
                }
                iconClass={ICON_TONES[local.tone]}
                title="Local storage"
                detail={local.text}
                action={
                  <span className={`block h-2 w-2 rounded-full ${DOTS[local.tone]}`} aria-hidden />
                }
              />
              <Row
                icon={<sync.icon className={`h-5 w-5 ${sync.spin ? 'animate-spin' : ''}`} />}
                iconClass={ICON_TONES[sync.tone]}
                title="Cloud Sync"
                detail={
                  <span className="flex items-center gap-1.5">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOTS[sync.tone]} ${sync.spin ? 'animate-pulse' : ''}`}
                      aria-hidden
                    />
                    {sync.text}
                  </span>
                }
                action={
                  user && (
                    <Switch
                      checked={syncEnabled}
                      disabled={syncSaving}
                      onCheckedChange={handleSyncToggle}
                      aria-label="Toggle Cloud Sync"
                      className={`cursor-pointer transition-colors data-[state=unchecked]:bg-muted-foreground/30 ${SWITCH_ON[sync.tone]}`}
                    />
                  )
                }
              />
            </Section>
          </div>
        </ScrollArea>

        {/* Actions */}
        <footer className="shrink-0 space-y-2 border-t border-border p-3">
          <button
            type="button"
            onClick={() => {
              setAccountPanelOpen(false)
              setSettingsOpen(true)
            }}
            className="group flex w-full cursor-pointer items-center gap-3 rounded-2xl border border-border bg-card px-3.5 py-3 text-left transition-colors hover:border-primary/50 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Settings className="h-5 w-5 transition-transform duration-300 group-hover:rotate-45" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-foreground">Settings</span>
              <span className="block text-xs text-muted-foreground">Customize your experience</span>
            </span>
            <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          </button>
          {user && (
            <>
              <Separator />
              <Button
                variant="outline"
                className="h-11 w-full cursor-pointer gap-2 rounded-xl border-red-500/30 bg-red-500/5 font-semibold text-red-600 hover:bg-red-500/15 hover:text-red-600 dark:text-red-400 dark:hover:text-red-400"
                disabled={signingOut !== null}
                onClick={() => setSignOutOpen(true)}
              >
                <LogOut className="h-4 w-4" />
                Sign out
              </Button>
              <SignOutDialog
                open={signOutOpen}
                onOpenChange={setSignOutOpen}
                busy={signingOut}
                canRemove={syncEnabled}
                onConfirm={handleSignOut}
              />
            </>
          )}
        </footer>
      </SheetContent>
    </Sheet>
  )
}
