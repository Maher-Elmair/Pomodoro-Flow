import { useShallow } from 'zustand/react/shallow'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type CSSProperties,
  type FocusEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from './ui/sheet'
import { Tooltip, TooltipContent, TooltipTrigger, useTooltipsEnabled } from './ui/tooltip'
import { Slider } from './ui/slider'
import { Switch } from './ui/switch'
import { Button } from './ui/button'
import { Separator } from './ui/separator'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog'
import { useStore } from '../stores/useStore'
import { useOnboardingStore } from '../stores/onboardingStore'
import { DEFAULT_SHORTCUTS } from '../domain/shortcuts/shortcuts'
import {
  Timer,
  Zap,
  Bell,
  Palette,
  Volume2,
  Globe,
  Sun,
  Moon,
  Monitor,
  AlertTriangle,
  RotateCcw,
  Database,
  Download,
  Upload,
  Layers,
  MessageSquare,
  PanelTop,
  Settings as SettingsIcon,
  MousePointerClick,
  Compass,
  X,
} from 'lucide-react'
import { toast } from 'sonner'

import { playUiSound } from '../lib/sounds'
import { downloadBackup, readBackupFile, applyBackup } from '../services/backup.service'
import { summarize } from '../domain/backup/backup.rules'
import type { BackupFile } from '../domain/backup/backup.schema'
import { HEADER_POSITIONS, type HeaderPosition } from '../domain/pomodoro/timer.types'

type Settings = ReturnType<typeof useStore.getState>['settings']
type IconType = ComponentType<{ className?: string }>

// ─── Layout notes ─────────────────────────────────────────────────────────────
// The drawer is `w-full` on phones and 420px from `sm` up, so the content width goes from
// ~200px (very small phones / split screens) to ~380px. The body is a CSS container
// (`@container`), and everything inside reacts to ITS width, not the screen width:
//   < 15rem : presets and themes stack in one column
//   < 18rem : danger-zone buttons go under their text (full width)
//   < 20rem : the language picker goes under its label
// Text that can be long is cut with "…" (`truncate` for one line, `line-clamp-*` for a few)
// and `min-w-0` is on every flex child that holds text (without it the cut cannot happen).
// The full text is in the tooltip (mouse / pen / keyboard focus).

const TIMER_PRESETS = [
  { label: 'Classic', focus: 25, short: 5, long: 15 },
  { label: 'Deep', focus: 50, short: 10, long: 30 },
  { label: 'Sprint', focus: 45, short: 15, long: 30 },
] as const

const THEMES = [
  { key: 'dark', icon: Moon, label: 'Dark', description: 'Easy on the eyes in low light' },
  { key: 'light', icon: Sun, label: 'Light', description: 'Bright interface for the daytime' },
  { key: 'system', icon: Monitor, label: 'System', description: 'Follow your device setting' },
] as const

type SliderKey =
  | 'pomodoroDuration'
  | 'shortBreakDuration'
  | 'longBreakDuration'
  | 'dailyGoal'
  | 'idleTimeoutMinutes'

interface SliderDef {
  key: SliderKey
  label: string
  unit: string
  min: number
  max: number
  step: number
}

const SLIDERS: Record<SliderKey, SliderDef> = {
  pomodoroDuration: {
    key: 'pomodoroDuration',
    label: 'Focus session',
    unit: ' min',
    min: 5,
    max: 90,
    step: 5,
  },
  shortBreakDuration: {
    key: 'shortBreakDuration',
    label: 'Short break',
    unit: ' min',
    min: 1,
    max: 30,
    step: 1,
  },
  longBreakDuration: {
    key: 'longBreakDuration',
    label: 'Long break',
    unit: ' min',
    min: 5,
    max: 60,
    step: 5,
  },
  dailyGoal: { key: 'dailyGoal', label: 'Daily goal', unit: ' sessions', min: 1, max: 24, step: 1 },
  idleTimeoutMinutes: {
    key: 'idleTimeoutMinutes',
    label: 'Idle timeout',
    unit: ' min',
    min: 1,
    max: 60,
    step: 1,
  },
}

type SwitchKey =
  | 'autoStartBreaks'
  | 'autoStartSessions'
  | 'requireTaskForSession'
  | 'idleDetectionEnabled'
  | 'notificationsEnabled'
  | 'soundEnabled'
  | 'uiSoundsEnabled'
  | 'hoverSoundsEnabled'
  | 'tooltipsEnabled'
  | 'headerFloating'
  | 'allowMultipleAmbientSounds'

interface SwitchDef {
  key: SwitchKey
  icon: IconType
  label: string
  description: (s: Settings) => string
  /** When this returns true the switch is disabled */
  disabledWhen?: (s: Settings) => boolean
  /** Shown in the tooltip while it is disabled */
  disabledNote?: string
}

const AUTOMATION_SWITCHES: SwitchDef[] = [
  {
    key: 'autoStartBreaks',
    icon: Zap,
    label: 'Auto-start breaks',
    description: () => 'Begin break countdown automatically',
  },
  {
    key: 'autoStartSessions',
    icon: Zap,
    label: 'Auto-start sessions',
    description: () => 'Resume focus after break ends',
  },
  {
    key: 'requireTaskForSession',
    icon: Zap,
    label: 'Require active task',
    description: () => 'Ask to pick a task before starting a focus session',
  },
  {
    key: 'tooltipsEnabled',
    icon: MessageSquare,
    label: 'Tooltips',
    description: () => 'Show hints that follow the cursor when hovering controls',
  },
  {
    key: 'idleDetectionEnabled',
    icon: Zap,
    label: 'Idle auto-pause',
    description: (s) => `Pause the timer after ${s.idleTimeoutMinutes} min without activity`,
  },
]

const SOUND_SWITCHES: SwitchDef[] = [
  {
    key: 'notificationsEnabled',
    icon: Bell,
    label: 'Browser notifications',
    description: () => 'Alerts when sessions complete',
  },
  {
    key: 'soundEnabled',
    icon: Volume2,
    label: 'Sound alerts',
    description: () => 'Audio tone on session complete',
  },
  {
    key: 'uiSoundsEnabled',
    icon: Volume2,
    label: 'UI sounds',
    description: () => 'Subtle tones for actions (start, tasks, mode, focus, etc.)',
  },
  {
    key: 'hoverSoundsEnabled',
    icon: Volume2,
    label: 'Hover sounds',
    description: () => 'Soft tick when hovering interactive items',
    disabledWhen: (s) => !s.uiSoundsEnabled,
    disabledNote: 'Turn on UI sounds to use this',
  },
  {
    key: 'allowMultipleAmbientSounds',
    icon: Volume2,
    label: 'Allow multiple ambient sounds',
    description: () => 'Layer several ambient tracks at the same time',
  },
]

const LAYOUT_SWITCHES: SwitchDef[] = [
  {
    key: 'headerFloating',
    icon: Layers,
    label: 'Floating header',
    description: () =>
      'Replace the header with a round button; hover shows the name, click shows the actions',
  },
]

const HEADER_POSITION_LABELS: Record<HeaderPosition, string> = {
  top: 'Top',
  left: 'Left',
  right: 'Right',
  bottom: 'Bottom',
}

const ALL_SWITCHES = [...AUTOMATION_SWITCHES, ...SOUND_SWITCHES, ...LAYOUT_SWITCHES]

// What the shared tooltip shows. Built from the current state on every render,
// so live values (like a slider while dragging) update while the tooltip is open.
interface TipData {
  icon: IconType
  title: string
  badge?: { label: string; on: boolean }
  description?: string
  /** Small line at the bottom, for example "Click to apply" */
  hint?: string
}

// Cursor on the thumb of every slider: open hand, closed hand while dragging; pointer on the track.
const SLIDER_CURSOR =
  'cursor-pointer **:[[role=slider]]:cursor-grab **:[[role=slider]:active]:cursor-grabbing'

// Keyboard focus ring for the plain <button>s.
const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-0'

// Tooltip description: at most three lines, then "…".
const TIP_DESCRIPTION_STYLE: CSSProperties = {
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: 3,
  overflow: 'hidden',
}

const MONO_STYLE: CSSProperties = { fontFamily: "'JetBrains Mono', monospace" }

// The tooltip key of the element under the pointer / focus: the nearest `data-tip` ancestor.
function tipKeyOf(target: EventTarget): string | null {
  if (!(target instanceof Element)) return null
  return target.closest<HTMLElement>('[data-tip]')?.dataset.tip ?? null
}

// ─── Building blocks ──────────────────────────────────────────────────────────

function Section({ children }: { children: ReactNode }) {
  return <div className="min-w-0 space-y-1">{children}</div>
}

function SectionLabel({ icon: Icon, title }: { icon: IconType; title: string }) {
  return (
    <div className="flex min-w-0 cursor-default items-center gap-2 pb-1 pt-3">
      <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span
        className="min-w-0 truncate text-muted-foreground"
        style={{
          fontSize: '0.7rem',
          fontWeight: 600,
          textTransform: 'uppercase',
          letterSpacing: '0.07em',
        }}
      >
        {title}
      </span>
    </div>
  )
}

/** A row with label + optional description on the left, control on the right */
function SettingRow({
  tipKey,
  label,
  description,
  disabled = false,
  children,
}: {
  tipKey: string
  label: string
  description?: string
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <div
      data-tip={tipKey}
      className={`flex items-center gap-3 px-2.5 py-2.5 @[20rem]:gap-4 @[20rem]:px-3 ${
        disabled ? 'cursor-not-allowed' : 'cursor-default'
      }`}
    >
      <div className={`min-w-0 flex-1 ${disabled ? 'opacity-60' : ''}`}>
        <p className="truncate text-foreground" style={{ fontSize: '0.875rem', fontWeight: 500 }}>
          {label}
        </p>
        {description && (
          <p
            className="mt-0.5 line-clamp-3 text-muted-foreground wrap-anywhere"
            style={{ fontSize: '0.75rem' }}
          >
            {description}
          </p>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

/** Full-width slider row — value prominent, slider spans the full card */
function SliderRow({
  tipKey,
  label,
  value,
  unit,
  min,
  max,
  step,
  onChange,
}: {
  tipKey: string
  label: string
  value: number
  unit: string
  min: number
  max: number
  step: number
  onChange: (v: number) => void
}) {
  return (
    <div
      data-tip={tipKey}
      className="min-w-0 cursor-default space-y-2.5 rounded-lg bg-secondary/60 px-2.5 py-3 @[20rem]:px-3"
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span
          className="min-w-0 truncate text-foreground"
          style={{ fontSize: '0.875rem', fontWeight: 500 }}
        >
          {label}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <span
            className="tabular-nums text-primary"
            style={{ ...MONO_STYLE, fontSize: '1rem', fontWeight: 600 }}
          >
            {value}
          </span>
          <span className="whitespace-nowrap text-muted-foreground" style={{ fontSize: '0.78rem' }}>
            {unit}
          </span>
        </div>
      </div>
      <Slider
        min={min}
        max={max}
        step={step}
        value={[value]}
        aria-label={label}
        onValueChange={([v]) => onChange(v)}
        className={`w-full ${SLIDER_CURSOR}`}
      />
      {/* Min / max labels. `min-w-0 truncate` keeps them inside the card, and the unit is
          dropped on very narrow widths (the value above already shows it). */}
      <div
        className="flex min-w-0 justify-between gap-2 text-muted-foreground"
        style={{ fontSize: '0.68rem' }}
      >
        <span className="min-w-0 truncate">
          {min}
          <span className="hidden @[15rem]:inline">{unit}</span>
        </span>
        <span className="min-w-0 truncate">
          {max}
          <span className="hidden @[15rem]:inline">{unit}</span>
        </span>
      </div>
    </div>
  )
}

// ─── Main Component ────────────────────────────────────────────────────────────
export function SettingsDrawer() {
  const { isSettingsOpen, setSettingsOpen, settings, updateSettings } = useStore(
    useShallow((s) => ({
      isSettingsOpen: s.isSettingsOpen,
      setSettingsOpen: s.setSettingsOpen,
      settings: s.settings,
      updateSettings: s.updateSettings,
    })),
  )
  const [resetOpen, setResetOpen] = useState(false)
  const [pending, setPending] = useState<BackupFile | null>(null)
  const [clearSessions, setClearSessions] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const onExport = () => {
    playUiSound('click')
    try {
      downloadBackup()
      toast.success('Backup downloaded')
    } catch {
      toast.error('Could not create the backup file')
    }
  }

  const onPickFile = async (file: File | undefined) => {
    if (!file) return
    try {
      setPending(await readBackupFile(file))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Invalid backup file')
    }
    if (fileRef.current) fileRef.current.value = ''
  }

  const runImport = (mode: 'merge' | 'replace') => {
    if (!pending) return
    applyBackup(pending, mode, { clearSessions })
    setPending(null)
    setClearSessions(false)
    toast.success(mode === 'merge' ? 'Backup merged' : 'Data replaced from backup')
  }

  const applyPreset = (p: (typeof TIMER_PRESETS)[number]) => {
    playUiSound('click')
    updateSettings({
      pomodoroDuration: p.focus,
      shortBreakDuration: p.short,
      longBreakDuration: p.long,
    })
  }

  const activePreset = TIMER_PRESETS.find(
    (p) =>
      p.focus === settings.pomodoroDuration &&
      p.short === settings.shortBreakDuration &&
      p.long === settings.longBreakDuration,
  )

  const applyTheme = (t: 'dark' | 'light' | 'system') => {
    playUiSound('click')
    updateSettings({ theme: t })
    if (t === 'dark') document.documentElement.classList.add('dark')
    else if (t === 'light') document.documentElement.classList.remove('dark')
    else
      document.documentElement.classList.toggle(
        'dark',
        window.matchMedia('(prefers-color-scheme: dark)').matches,
      )
  }

  const confirmReset = () => {
    updateSettings({
      pomodoroDuration: 25,
      shortBreakDuration: 5,
      longBreakDuration: 15,
      autoStartBreaks: false,
      autoStartSessions: false,
      notificationsEnabled: true,
      soundEnabled: true,
      uiSoundsEnabled: true,
      hoverSoundsEnabled: false,
      tooltipsEnabled: true,
      headerPosition: 'top',
      headerFloating: false,
      requireTaskForSession: true,
      theme: 'dark',
      dailyGoal: 8,
      idleDetectionEnabled: false,
      idleTimeoutMinutes: 10,
      allowMultipleAmbientSounds: false,
    })
    applyTheme('dark')
    setResetOpen(false)
  }

  const toggleSetting = (key: SwitchKey, value: boolean) => {
    playUiSound('toggle')
    if (key === 'notificationsEnabled' && value && 'Notification' in window) {
      void Notification.requestPermission()
    }
    updateSettings({ [key]: value } as Partial<Settings>)
  }

  const renderSwitch = (def: SwitchDef) => {
    const disabled = def.disabledWhen?.(settings) ?? false
    return (
      <SettingRow
        key={def.key}
        tipKey={`switch:${def.key}`}
        label={def.label}
        description={def.description(settings)}
        disabled={disabled}
      >
        <Switch
          checked={settings[def.key]}
          onCheckedChange={(v) => toggleSetting(def.key, v)}
          disabled={disabled}
          aria-label={def.label}
          className="cursor-pointer disabled:cursor-not-allowed"
        />
      </SettingRow>
    )
  }

  const renderSlider = (def: SliderDef) => (
    <SliderRow
      key={def.key}
      tipKey={`slider:${def.key}`}
      label={def.label}
      value={settings[def.key]}
      unit={def.unit}
      min={def.min}
      max={def.max}
      step={def.step}
      onChange={(v) => updateSettings({ [def.key]: v } as Partial<Settings>)}
    />
  )

  // ---------- Tooltip ----------
  // One tooltip for the whole drawer, following the cursor (portal + position:fixed, clamped to
  // the viewport). It always sits at the same offset from the pointer. The position is written
  // straight to the DOM, so mouse moves never re-render. Keyboard focus shows it under the
  // focused element. Scrolling and the wheel close it. Touch screens never show it.
  // (Escape is left alone: it closes the drawer.)
  const tooltipsEnabled = useTooltipsEnabled()
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  )
  const [hovered, setHovered] = useState(false)
  const [tipId, setTipId] = useState<string | null>(null)
  const lastPos = useRef({ x: 0, y: 0 })
  const tipRef = useRef<HTMLDivElement>(null)

  // Closing or reopening the drawer clears a stale tooltip (no mouseleave fires when the
  // content unmounts). Adjusting state while rendering is the supported way to do this.
  const [prevOpen, setPrevOpen] = useState(isSettingsOpen)
  if (prevOpen !== isSettingsOpen) {
    setPrevOpen(isSettingsOpen)
    setHovered(false)
  }
  const tipVisible = hovered && isSettingsOpen && !resetOpen && pending === null

  const placeTip = useCallback(() => {
    const el = tipRef.current
    if (!el) return
    const gap = 10
    const pad = 12
    const { x: cx, y: cy } = lastPos.current
    // Measure where the element really sits (cancels zoom / transformed ancestors).
    el.style.transform = 'translate(0px, 0px)'
    const rect = el.getBoundingClientRect()
    const k = el.offsetWidth ? rect.width / el.offsetWidth : 1
    let x = cx + gap
    let y = cy + gap
    if (x + rect.width + pad > window.innerWidth) x = cx - rect.width - gap
    if (y + rect.height + pad > window.innerHeight) y = cy - rect.height - gap
    x = Math.max(pad, x)
    y = Math.max(pad, y)
    el.style.transform = `translate(${(x - rect.left) / k}px, ${(y - rect.top) / k}px)`
  }, [])

  // Re-place after the content (and so the size) changes.
  useLayoutEffect(() => {
    placeTip()
  }, [placeTip, tipVisible, tipId, mounted, settings])

  // While open: scrolling or the wheel closes it.
  useEffect(() => {
    if (!hovered) return
    const close = () => setHovered(false)
    window.addEventListener('scroll', close, true)
    window.addEventListener('wheel', close, { passive: true })
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('wheel', close)
    }
  }, [hovered])

  // Event delegation: the scrolling body listens once, and any element with `data-tip="key"`
  // gets a tooltip. (No helper that is called during render, so no ref is touched in render.)
  const hideTip = () => setHovered(false)

  const handleOver = (e: MouseEvent) => {
    const key = tipKeyOf(e.target)
    if (!key) {
      setHovered(false)
      return
    }
    lastPos.current = { x: e.clientX, y: e.clientY }
    setTipId(key)
    setHovered(true)
    placeTip()
  }

  const handleMove = (e: MouseEvent) => {
    if (!hovered) return
    lastPos.current = { x: e.clientX, y: e.clientY }
    placeTip()
  }

  // Keyboard focus: the tooltip goes under the focused element.
  const handleFocus = (e: FocusEvent) => {
    const key = tipKeyOf(e.target)
    if (!key || !(e.target instanceof HTMLElement) || !e.target.matches(':focus-visible')) return
    const r = e.target.getBoundingClientRect()
    lastPos.current = { x: r.left + r.width / 2, y: r.bottom - 10 }
    setTipId(key)
    setHovered(true)
    placeTip()
  }

  const buildTip = (key: string): TipData | null => {
    const sep = key.indexOf(':')
    const kind = sep === -1 ? key : key.slice(0, sep)
    const id = sep === -1 ? '' : key.slice(sep + 1)

    switch (kind) {
      case 'preset': {
        const p = TIMER_PRESETS.find((x) => x.label === id)
        if (!p) return null
        const active = activePreset?.label === p.label
        return {
          icon: Timer,
          title: `${p.label} preset`,
          badge: active ? { label: 'Active', on: true } : undefined,
          description: `${p.focus} min focus · ${p.short} min short break · ${p.long} min long break`,
          hint: active ? 'Currently in use' : 'Click to apply',
        }
      }
      case 'slider': {
        const def = SLIDERS[id as SliderKey]
        if (!def) return null
        const value = settings[def.key]
        return {
          icon: Timer,
          title: def.label,
          badge: { label: `${value}${def.unit}`, on: true },
          description: `Pick a value from ${def.min} to ${def.max}${def.unit}`,
          hint: 'Drag, or use the arrow keys',
        }
      }
      case 'switch': {
        const def = ALL_SWITCHES.find((x) => x.key === id)
        if (!def) return null
        const on = settings[def.key]
        const disabled = def.disabledWhen?.(settings) ?? false
        return {
          icon: def.icon,
          title: def.label,
          badge: { label: on ? 'On' : 'Off', on },
          description: def.description(settings),
          hint: disabled
            ? def.disabledNote
            : on
              ? 'Use the switch to turn off'
              : 'Use the switch to turn on',
        }
      }
      case 'theme': {
        const t = THEMES.find((x) => x.key === id)
        if (!t) return null
        const active = settings.theme === t.key
        return {
          icon: t.icon,
          title: `${t.label} theme`,
          badge: active ? { label: 'Active', on: true } : undefined,
          description: t.description,
          hint: active ? 'Currently in use' : 'Click to apply',
        }
      }
      case 'language':
        return {
          icon: Globe,
          title: 'Language',
          badge: { label: 'English', on: true },
          description: 'Only English is available for now. More languages are coming soon.',
        }
      case 'headerPosition':
        return {
          icon: PanelTop,
          title: 'Header position',
          badge: { label: HEADER_POSITION_LABELS[settings.headerPosition ?? 'top'], on: true },
          description:
            'Dock the header to the top, left, right or bottom of the screen. Small screens always use the bottom bar.',
          hint: 'Click to choose',
        }
      case 'replayTour':
        return {
          icon: Compass,
          title: 'Welcome tour',
          description: 'A short walkthrough of the timer, tasks and stats. Nothing is changed.',
          hint: 'Click to start',
        }
      case 'export':
        return {
          icon: Download,
          title: 'Export backup',
          description: 'Download a JSON backup of your tasks, sessions, stats and settings.',
          hint: 'Click to download',
        }
      case 'import':
        return {
          icon: Upload,
          title: 'Import backup',
          description:
            'Restore a JSON backup. You choose Merge or Replace before anything changes.',
          hint: 'Click to choose a file',
        }
      case 'resetShortcuts':
        return {
          icon: RotateCcw,
          title: 'Reset keyboard shortcuts',
          description: 'Restore the default keys. Other settings are kept, and you can undo it.',
          hint: 'Click to reset',
        }
      case 'resetSettings':
        return {
          icon: RotateCcw,
          title: 'Reset settings',
          description: 'Restore every setting to its default. Your tasks and history are kept.',
          hint: 'Click to review',
        }
      case 'notifBlocked':
        return {
          icon: AlertTriangle,
          title: 'Notifications blocked',
          description: 'Allow notifications for this site in your browser settings.',
        }
      default:
        return null
    }
  }

  const tipItem = tipId ? buildTip(tipId) : null
  const tipOff = tipItem?.badge ? !tipItem.badge.on : false

  const dialogClass = 'max-h-[90dvh] max-w-[calc(100%-1.5rem)] overflow-y-auto sm:max-w-sm'

  return (
    <Sheet open={isSettingsOpen} onOpenChange={setSettingsOpen}>
      <SheetContent
        side="right"
        className="flex w-full flex-col overflow-hidden p-0 sm:max-w-105 [&>button:not([data-custom-close])]:hidden"
      >
        {/* Custom close button with a tooltip. It sits above the scroll area (z-10) so it stays
            visible while the content scrolls. SheetClose triggers onOpenChange(false). The
            built-in close button of SheetContent is hidden by the class on SheetContent. */}
        <Tooltip>
          <TooltipTrigger asChild>
            <SheetClose asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                data-custom-close
                aria-label="Close (Esc)"
                className="absolute inset-e-3 top-2 z-10 size-8 cursor-pointer rounded-full text-muted-foreground sm:top-2.5"
              >
                <X className="size-4" aria-hidden />
              </Button>
            </SheetClose>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="flex items-center gap-2">
            <span>Close</span>
            <kbd className="rounded border border-border/60 bg-muted/20 px-1.5 py-0.5 font-mono text-[10px] leading-none">
              Esc
            </kbd>
          </TooltipContent>
        </Tooltip>

        {/* Header. The right padding keeps the text clear of the close (X) button. */}
        <SheetHeader className="shrink-0 border-b border-border py-3 pl-4 pr-12 sm:py-4 sm:pl-5 sm:pr-14">
          <div className="flex items-center gap-2">
            <SettingsIcon className="h-4 w-4 shrink-0 text-primary" aria-hidden />
            <SheetTitle className="truncate" style={{ fontSize: '1rem', fontWeight: 600 }}>
              Settings
            </SheetTitle>
          </div>
          <SheetDescription
            className="line-clamp-2 text-muted-foreground"
            style={{ fontSize: '0.78rem' }}
          >
            Customize your Pomodoro experience
          </SheetDescription>
        </SheetHeader>

        {/* Scrollable body. @container: everything inside follows this width, not the screen. */}
        <div
          className="@container min-w-0 flex-1 overflow-y-auto overscroll-contain px-3 sm:px-5"
          style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
          onMouseOver={handleOver}
          onMouseMove={handleMove}
          onMouseLeave={hideTip}
          onFocus={handleFocus}
          onBlur={hideTip}
        >
          {/* ── Timer Durations ─────────────────────────── */}
          <Section>
            <SectionLabel icon={Timer} title="Timer Durations" />
            <div className="grid grid-cols-1 gap-2 pb-2.5 @[15rem]:grid-cols-3">
              {TIMER_PRESETS.map((p) => {
                const active = activePreset?.label === p.label
                return (
                  <button
                    key={p.label}
                    type="button"
                    aria-pressed={active}
                    data-tip={`preset:${p.label}`}
                    onClick={() => applyPreset(p)}
                    className={`min-w-0 touch-manipulation select-none rounded-lg border px-2 py-2.5 transition-all ${FOCUS_RING} ${
                      active
                        ? 'cursor-default border-primary/40 bg-primary/8 text-primary'
                        : 'cursor-pointer border-border bg-secondary text-muted-foreground hover:border-border/80 hover:text-foreground'
                    }`}
                  >
                    <span
                      className="block truncate"
                      style={{ fontSize: '0.78rem', fontWeight: 600 }}
                    >
                      {p.label}
                    </span>
                    <span
                      className="block truncate tabular-nums"
                      style={{ ...MONO_STYLE, fontSize: '0.68rem' }}
                    >
                      {p.focus}/{p.short}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className="space-y-2.5">
              {renderSlider(SLIDERS.pomodoroDuration)}
              {renderSlider(SLIDERS.shortBreakDuration)}
              {renderSlider(SLIDERS.longBreakDuration)}
              {renderSlider(SLIDERS.dailyGoal)}
            </div>
          </Section>

          <Separator className="my-4 opacity-50" />

          {/* ── Automation ─────────────────────────────── */}
          <Section>
            <SectionLabel icon={Zap} title="Automation" />
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
              {AUTOMATION_SWITCHES.map(renderSwitch)}
            </div>
            {settings.idleDetectionEnabled && (
              <div className="pt-2.5">{renderSlider(SLIDERS.idleTimeoutMinutes)}</div>
            )}
          </Section>

          <Separator className="my-4 opacity-50" />

          {/* ── Notifications & Sound ──────────────────── */}
          <Section>
            <SectionLabel icon={Bell} title="Notifications & Sound" />
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
              {SOUND_SWITCHES.map(renderSwitch)}
            </div>
            {'Notification' in window && Notification.permission === 'denied' && (
              <p
                data-tip="notifBlocked"
                className="mt-2 flex cursor-default items-start gap-1.5 rounded-lg border border-yellow-500/20 bg-yellow-500/8 px-3 py-2 text-yellow-400"
                style={{ fontSize: '0.75rem' }}
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span className="line-clamp-2 min-w-0 wrap-anywhere">
                  Notifications blocked — allow them in browser settings
                </span>
              </p>
            )}
          </Section>

          <Separator className="my-4 opacity-50" />

          {/* ── Appearance ─────────────────────────────── */}
          <Section>
            <div className="min-w-0 rounded-2xl border border-border/60 bg-secondary/20 p-3 @[20rem]:p-5">
              <SectionLabel icon={Palette} title="Appearance" />
              <div className="mt-1 grid grid-cols-1 gap-2 @[15rem]:grid-cols-3 @[20rem]:gap-3">
                {THEMES.map(({ key, icon: Icon, label }) => {
                  const active = settings.theme === key
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={active}
                      data-tip={`theme:${key}`}
                      onClick={() => applyTheme(key)}
                      className={`flex min-w-0 touch-manipulation select-none flex-col items-center gap-2 rounded-xl border py-3 transition-all @[20rem]:py-4 ${FOCUS_RING} ${
                        active
                          ? 'cursor-default border-primary/40 bg-primary/8 text-primary'
                          : 'cursor-pointer border-border bg-secondary text-muted-foreground hover:border-border/80 hover:text-foreground'
                      }`}
                    >
                      <Icon
                        className="h-4.5 w-4.5 shrink-0"
                        style={{ width: '1.1rem', height: '1.1rem' }}
                      />
                      <span
                        className="w-full truncate px-1"
                        style={{ fontSize: '0.78rem', fontWeight: 500 }}
                      >
                        {label}
                      </span>
                    </button>
                  )
                })}
              </div>

              <div className="mt-4 space-y-2 @[20rem]:mt-5">
                {/* Language: label and picker share a row; on narrow widths the picker wraps
                    under the label and takes the full width. */}
                <div
                  data-tip="language"
                  className="flex cursor-default flex-wrap items-center gap-x-2.5 gap-y-2 rounded-lg border border-border bg-secondary/40 px-3 py-3 @[20rem]:px-3.5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <Globe className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span
                      className="min-w-0 flex-1 truncate text-foreground"
                      style={{ fontSize: '0.8125rem', fontWeight: 500 }}
                    >
                      Language
                    </span>
                  </div>
                  <Select
                    value="en"
                    onValueChange={() => {
                      /* only English is available for now */
                    }}
                  >
                    <SelectTrigger
                      className="h-8 w-full cursor-pointer @[20rem]:w-38"
                      style={{ fontSize: '0.75rem' }}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="en" style={{ fontSize: '0.8125rem' }}>
                        English
                      </SelectItem>
                      <SelectItem value="ar" disabled style={{ fontSize: '0.8125rem' }}>
                        <span className="flex w-full items-center gap-2">
                          <span className="flex-1">العربية</span>
                          <span
                            className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-primary uppercase tracking-wide"
                            style={{
                              fontSize: '0.65rem',
                              fontWeight: 600,
                              letterSpacing: '0.05em',
                            }}
                          >
                            Soon
                          </span>
                        </span>
                      </SelectItem>
                      <SelectItem value="other" disabled style={{ fontSize: '0.8125rem' }}>
                        <span className="flex w-full items-center gap-2">
                          <span className="flex-1">Other language</span>
                          <span
                            className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-primary uppercase tracking-wide"
                            style={{
                              fontSize: '0.65rem',
                              fontWeight: 600,
                              letterSpacing: '0.05em',
                            }}
                          >
                            Soon
                          </span>
                        </span>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {/* Header position: only medium and large screens can place it, so the row
                    is hidden below sm (the bottom bar is fixed there). */}
                <div
                  data-tip="headerPosition"
                  className="hidden cursor-default flex-wrap items-center gap-x-2.5 gap-y-2 rounded-lg border border-border bg-secondary/40 px-3 py-3 sm:flex @[20rem]:px-3.5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <PanelTop className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span
                      className="min-w-0 flex-1 truncate text-foreground"
                      style={{ fontSize: '0.8125rem', fontWeight: 500 }}
                    >
                      Header position
                    </span>
                  </div>
                  <Select
                    value={settings.headerPosition}
                    onValueChange={(v) => updateSettings({ headerPosition: v as HeaderPosition })}
                  >
                    <SelectTrigger
                      aria-label="Header position"
                      className="h-8 w-full cursor-pointer @[20rem]:w-38"
                      style={{ fontSize: '0.75rem' }}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {HEADER_POSITIONS.map((pos) => (
                        <SelectItem key={pos} value={pos} style={{ fontSize: '0.8125rem' }}>
                          {HEADER_POSITION_LABELS[pos]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                  {LAYOUT_SWITCHES.map(renderSwitch)}
                </div>
              </div>
            </div>
          </Section>

          <Separator className="my-4 opacity-50" />

          {/* ── Data ───────────────────────────────────── */}
          <Section>
            <SectionLabel icon={Database} title="Data" />
            <div className="min-w-0 cursor-default space-y-2.5 rounded-xl border border-border p-3">
              <p
                className="line-clamp-3 text-muted-foreground wrap-anywhere"
                style={{ fontSize: '0.75rem' }}
              >
                Download a JSON backup of tasks, sessions, stats and settings — or restore one.
              </p>
              <p
                className="line-clamp-2 text-red-500/80 wrap-anywhere dark:text-red-400/80"
                style={{ fontSize: '0.65rem', fontWeight: 300 }}
              >
                Beta — new feature, still under testing and development.
              </p>
              <div className="grid grid-cols-1 gap-2 @[16rem]:grid-cols-2">
                <Button
                  variant="outline"
                  size="sm"
                  data-tip="export"
                  className="min-w-0 cursor-pointer"
                  onClick={onExport}
                >
                  <Download className="mr-1.5 h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">Export</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  data-tip="import"
                  className="min-w-0 cursor-pointer"
                  onClick={() => {
                    playUiSound('click')
                    fileRef.current?.click()
                  }}
                >
                  <Upload className="mr-1.5 h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">Import</span>
                </Button>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  void onPickFile(e.target.files?.[0])
                }}
              />
            </div>
          </Section>

          <Separator className="my-4 opacity-50" />

          {/* ── Help ───────────────────────────────────── */}
          <Section>
            <SectionLabel icon={Compass} title="Help" />
            <div className="flex min-w-0 cursor-default flex-wrap items-center gap-x-2.5 gap-y-2 rounded-xl border border-border p-3">
              <div className="min-w-0 flex-1">
                <p className="text-foreground" style={{ fontSize: '0.8125rem', fontWeight: 500 }}>
                  Welcome tour
                </p>
                <p className="text-muted-foreground" style={{ fontSize: '0.75rem' }}>
                  A one-minute walkthrough of the app.
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                data-tip="replayTour"
                className="w-full cursor-pointer @[20rem]:w-auto"
                onClick={() => {
                  setSettingsOpen(false)
                  // Let the drawer finish closing, so the tour never opens behind it.
                  setTimeout(() => useOnboardingStore.getState().start(true), 350)
                }}
              >
                Replay tour
              </Button>
            </div>
          </Section>

          <Separator className="my-4 opacity-50" />

          {/* ── Danger Zone ────────────────────────────── */}
          {/* One card, two identical rows (text on the left, button on the right). On narrow
              widths the button goes under the text and takes the full width. Both buttons share
              the same destructive style. */}
          <Section>
            <SectionLabel icon={AlertTriangle} title="Danger Zone" />
            <div className="mb-2 min-w-0 divide-y divide-border overflow-hidden rounded-xl border border-border">
              <div className="flex flex-col gap-2.5 px-3 py-3 @[18rem]:flex-row @[18rem]:items-center @[18rem]:justify-between @[18rem]:gap-3">
                <div className="min-w-0 cursor-default">
                  <p
                    className="truncate text-foreground"
                    style={{ fontSize: '0.875rem', fontWeight: 500 }}
                  >
                    Reset keyboard shortcuts
                  </p>
                  <p
                    className="mt-0.5 line-clamp-3 text-muted-foreground wrap-anywhere"
                    style={{ fontSize: '0.75rem' }}
                  >
                    Restore the default keys — other settings are kept
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  data-tip="resetShortcuts"
                  className="w-full cursor-pointer border-destructive/25 text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive @[18rem]:w-20 @[18rem]:shrink-0"
                  onClick={() => {
                    const previous = useStore.getState().settings.shortcuts
                    updateSettings({ shortcuts: DEFAULT_SHORTCUTS })
                    toast.success('Keyboard shortcuts restored to defaults', {
                      action: {
                        label: 'Undo',
                        onClick: () => updateSettings({ shortcuts: previous }),
                      },
                    })
                  }}
                >
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5 shrink-0" />
                  Reset
                </Button>
              </div>
              <div className="flex flex-col gap-2.5 px-3 py-3 @[18rem]:flex-row @[18rem]:items-center @[18rem]:justify-between @[18rem]:gap-3">
                <div className="min-w-0 cursor-default">
                  <p
                    className="truncate text-foreground"
                    style={{ fontSize: '0.875rem', fontWeight: 500 }}
                  >
                    Reset settings
                  </p>
                  <p
                    className="mt-0.5 line-clamp-3 text-muted-foreground wrap-anywhere"
                    style={{ fontSize: '0.75rem' }}
                  >
                    Restore all defaults — data is kept
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  data-tip="resetSettings"
                  className="w-full cursor-pointer border-destructive/25 text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive @[18rem]:w-20 @[18rem]:shrink-0"
                  onClick={() => setResetOpen(true)}
                >
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5 shrink-0" />
                  Reset
                </Button>
              </div>
            </div>
          </Section>
        </div>
      </SheetContent>

      <AlertDialog open={resetOpen} onOpenChange={setResetOpen}>
        <AlertDialogContent className={dialogClass}>
          <AlertDialogHeader>
            <AlertDialogTitle className="wrap-anywhere">Reset all settings?</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              This restores timer durations, automation, notifications, sound, theme, and your daily
              goal to defaults. Your tasks and history are kept.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cursor-pointer">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmReset}
              className="cursor-pointer bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Reset settings
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={pending !== null}
        onOpenChange={(o) => {
          if (!o) setPending(null)
        }}
      >
        <AlertDialogContent className={dialogClass}>
          <AlertDialogHeader>
            <AlertDialogTitle className="wrap-anywhere">Restore this backup?</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              {pending
                ? `${summarize(pending).tasks} tasks · ${summarize(pending).sessions} sessions · ${summarize(pending).days} days · exported ${new Date(summarize(pending).exportedAt).toLocaleString()}. Merge keeps your current data; replace overwrites it.`
                : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <label
            className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-2.5"
            style={{ fontSize: '0.75rem' }}
          >
            <input
              type="checkbox"
              className="mt-0.5 shrink-0 cursor-pointer accent-destructive"
              checked={clearSessions}
              onChange={(e) => setClearSessions(e.target.checked)}
            />
            <span className="min-w-0 text-muted-foreground wrap-anywhere">
              <span className="text-foreground" style={{ fontWeight: 600 }}>
                Also clear session history
              </span>{' '}
              (Replace only). Off by default — your past sessions are kept and merged.
            </span>
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel className="cursor-pointer">Cancel</AlertDialogCancel>
            <Button
              variant="outline"
              size="sm"
              className="cursor-pointer"
              onClick={() => runImport('merge')}
            >
              Merge
            </Button>
            <AlertDialogAction
              onClick={() => runImport('replace')}
              className="cursor-pointer bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Replace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {mounted &&
        tooltipsEnabled &&
        createPortal(
          // Outer element = position only; inner = fade/scale (separate transforms).
          // z-100 keeps it above the drawer and its overlay.
          <div
            ref={tipRef}
            role="tooltip"
            aria-hidden={!tipVisible}
            className="pointer-events-none fixed left-0 top-0 z-9999 w-56 max-w-[calc(100vw-1.5rem)] [@media(hover:none)]:hidden"
          >
            <div
              className={`origin-top-left rounded-lg border border-border bg-popover p-2.5 text-popover-foreground shadow-md transition-[opacity,scale] duration-150 ease-out motion-reduce:transition-none ${
                tipVisible && tipItem ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
              }`}
            >
              {tipItem && (
                <>
                  <div className="flex items-start gap-2.5">
                    <div
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                        tipOff ? 'bg-secondary' : 'bg-primary/15'
                      }`}
                    >
                      <tipItem.icon
                        className={`h-3.5 w-3.5 ${tipOff ? 'text-muted-foreground' : 'text-primary'}`}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="min-w-0 truncate text-xs font-semibold text-foreground">
                          {tipItem.title}
                        </p>
                        {tipItem.badge && (
                          <span
                            className={`inline-flex max-w-[45%] shrink-0 items-center truncate rounded-sm px-1 py-0.5 text-[10px] font-medium tabular-nums ${
                              tipItem.badge.on
                                ? 'bg-primary/10 text-primary'
                                : 'bg-secondary text-muted-foreground'
                            }`}
                          >
                            {tipItem.badge.label}
                          </span>
                        )}
                      </div>
                      {tipItem.description && (
                        <p
                          className="mt-0.5 text-[11px] leading-snug text-muted-foreground wrap-anywhere"
                          style={TIP_DESCRIPTION_STYLE}
                        >
                          {tipItem.description}
                        </p>
                      )}
                    </div>
                  </div>

                  {tipItem.hint && (
                    <p className="mt-2.5 flex items-center gap-1.5 border-t border-border pt-2 text-[11px] text-muted-foreground">
                      <MousePointerClick className="h-3 w-3 shrink-0" aria-hidden />
                      <span className="min-w-0 truncate">{tipItem.hint}</span>
                    </p>
                  )}
                </>
              )}
            </div>
          </div>,
          document.body,
        )}
    </Sheet>
  )
}
