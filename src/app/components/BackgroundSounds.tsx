import { useShallow } from 'zustand/react/shallow'
import { useTooltipsEnabled } from './ui/tooltip'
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
} from 'react'
import { createPortal } from 'react-dom'
import {
  Volume2,
  VolumeX,
  Volume1,
  CloudRain,
  Trees,
  Coffee,
  Wind,
  Waves,
  Flame,
  Music,
  Bird,
  Train,
  Bug,
  Sprout,
  Mountain,
  Info,
  MousePointerClick,
} from 'lucide-react'
import { ScrollArea } from './ui/scroll-area'
import { Slider } from './ui/slider'
import { useStore } from '../stores/useStore'
import { motion } from 'motion/react'
import { playUiSound, playVolumeTick } from '../lib/sounds'
import { createSoundInstance, type SoundInstance } from '../lib/ambient'
import {
  getAmbientAudioContext,
  isAmbientAudioRunning,
  unlockAmbientAudio,
} from '../lib/ambientContext'

interface SoundMeta {
  id: string
  label: string
  description: string
  icon: ComponentType<{ className?: string }>
}

const SOUNDS: SoundMeta[] = [
  { id: 'rain', label: 'Rain', description: 'Gentle rainfall', icon: CloudRain },
  { id: 'forest', label: 'Forest', description: 'Birds & rustling leaves', icon: Trees },
  { id: 'coffee', label: 'Coffee Shop', description: 'Warm café murmur', icon: Coffee },
  { id: 'noise', label: 'White Noise', description: 'Broadband focus masking', icon: Wind },
  { id: 'ocean', label: 'Ocean Waves', description: 'Rolling waves, deeply calm', icon: Waves },
  { id: 'fire', label: 'Fireplace', description: 'Crackling warmth', icon: Flame },
  { id: 'birds', label: 'Birdsong', description: 'Morning chirps', icon: Bird },
  { id: 'pink', label: 'Pink Noise', description: 'Balanced deep masking', icon: Music },
  { id: 'train', label: 'Train Ride', description: 'Rhythmic carriage hum', icon: Train },
  { id: 'crickets', label: 'Night Crickets', description: 'Late evening chorus', icon: Bug },
  { id: 'meadow', label: 'Meadow Breeze', description: 'Wind across open grass', icon: Sprout },
  { id: 'valley', label: 'Mountain Valley', description: 'Distant open-air calm', icon: Mountain },
]

// What the shared tooltip shows. Built from the current state on every render,
// so live values (like the volume while dragging) update while the tooltip is open.
interface TipData {
  icon: ComponentType<{ className?: string }>
  title: string
  badge?: { label: string; on: boolean }
  description?: string
  rows?: { label: string; value: string }[]
  /** 0–100, drawn as a thin bar under the rows */
  meter?: number
  /** Small line at the bottom, for example "Click to play" */
  hint?: string
}

// ---------- Layout notes ----------
// Everything below reacts to the card's OWN width (container queries), not the screen width:
//   < 11rem  : tiny. Header shows only "3/12", the % label is hidden.
//   < 14rem  : one column of sounds.
//   >= 14rem : two columns.   >= 26rem : three columns.
// Every text that can be long uses `truncate` (ends with "…") and has a tooltip with the full text.
// `min-w-0` is on every flex/grid child that holds text, otherwise `truncate` cannot shrink it.

// Keyboard focus ring shared by the clickable things in the card.
const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-0'

// Tooltip description: at most two lines, then "…".
const TIP_DESCRIPTION_STYLE: CSSProperties = {
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: 2,
  overflow: 'hidden',
}

const MONO_STYLE: CSSProperties = { fontFamily: "'JetBrains Mono', monospace" }

// The tooltip key of the element under the pointer / focus: the nearest `data-tip` ancestor.
function tipKeyOf(target: EventTarget): string | null {
  if (!(target instanceof Element)) return null
  return target.closest<HTMLElement>('[data-tip]')?.dataset.tip ?? null
}

// ---------- Playback engine (real recordings, see lib/ambient.ts) ----------
export function BackgroundSounds() {
  const { activeSounds, soundVolume, toggleSound, setSoundVolume } = useStore(
    useShallow((s) => ({
      activeSounds: s.activeSounds,
      soundVolume: s.soundVolume,
      toggleSound: s.toggleSound,
      setSoundVolume: s.setSoundVolume,
    })),
  )
  const instancesRef = useRef<Map<string, SoundInstance>>(new Map())
  const loadingRef = useRef<Set<string>>(new Set())
  const prevVolumeRef = useRef(soundVolume > 0 ? soundVolume : 0.5)

  // startSound / stopSound / syncPlayback only touch refs and the store, so they are stable
  // (empty or stable deps). That lets the effects below list them without re-running.
  const startSound = useCallback((id: string) => {
    if (!isAmbientAudioRunning()) return
    const ctx = getAmbientAudioContext()
    if (!ctx || ctx.state !== 'running') return
    if (instancesRef.current.has(id) || loadingRef.current.has(id)) return
    loadingRef.current.add(id)
    // Read the latest volume straight from the store (no ref written during render).
    createSoundInstance(ctx, id, useStore.getState().soundVolume)
      .then((inst) => {
        loadingRef.current.delete(id)
        if (!inst) return
        // The sound may have been toggled off while the file was loading.
        if (!useStore.getState().activeSounds.includes(id)) {
          inst.cleanup()
          try {
            inst.master.disconnect()
          } catch {
            /* already disconnected — safe to ignore */
          }
          return
        }
        instancesRef.current.set(id, inst)
      })
      .catch(() => {
        loadingRef.current.delete(id)
      })
  }, [])

  const stopSound = useCallback((id: string) => {
    const inst = instancesRef.current.get(id)
    if (!inst) return
    inst.scheduled.forEach((t) => clearTimeout(t))
    inst.cleanup()
    try {
      inst.master.disconnect()
    } catch {
      /* node already stopped / disconnected — safe to ignore */
    }
    instancesRef.current.delete(id)
  }, [])

  // Make the playing sounds match the given list: stop the extras, start the missing ones.
  const syncPlayback = useCallback(
    (sounds: string[]) => {
      instancesRef.current.forEach((_, id) => {
        if (!sounds.includes(id)) stopSound(id)
      })
      if (!isAmbientAudioRunning()) return
      sounds.forEach((id) => {
        if (!instancesRef.current.has(id)) startSound(id)
      })
    },
    [startSound, stopSound],
  )

  useEffect(() => {
    syncPlayback(activeSounds)
  }, [activeSounds, syncPlayback])

  // Persisted activeSounds restore after refresh — resume only after a user gesture.
  useEffect(() => {
    const onGesture = () => {
      void unlockAmbientAudio().then((ok) => {
        if (!ok) return
        syncPlayback(useStore.getState().activeSounds)
      })
    }
    document.addEventListener('pointerdown', onGesture, { once: true, capture: true })
    document.addEventListener('keydown', onGesture, { once: true, capture: true })
    return () => {
      document.removeEventListener('pointerdown', onGesture, { capture: true })
      document.removeEventListener('keydown', onGesture, { capture: true })
    }
  }, [syncPlayback])

  useEffect(() => {
    instancesRef.current.forEach((inst) => {
      inst.master.gain.value = soundVolume * inst.baseGain
    })
  }, [soundVolume])

  useEffect(() => {
    if (soundVolume > 0) prevVolumeRef.current = soundVolume
  }, [soundVolume])

  useEffect(
    () => () => {
      instancesRef.current.forEach((_, id) => stopSound(id))
    },
    [stopSound],
  )

  const volumePercent = Math.round(soundVolume * 100)
  const volumeLabel = soundVolume === 0 ? 'Muted' : `${volumePercent}%`
  const statusText =
    activeSounds.length === 0
      ? 'Select a sound above to start playing'
      : 'Now playing · pick another to switch'

  // ---------- Tooltip ----------
  // One tooltip for the whole card, following the cursor (portal + position:fixed, clamped to
  // the viewport). It always sits at the same offset from the pointer. The position is written
  // straight to the DOM, so mouse moves never re-render. Keyboard focus shows it under the
  // focused element. Escape, scrolling and the wheel close it. Touch screens never show it.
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
  }, [placeTip, hovered, tipId, mounted, activeSounds.length, volumePercent])

  // While open: Escape, scrolling or the wheel closes it.
  useEffect(() => {
    if (!hovered) return
    const close = () => setHovered(false)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', close, true)
    window.addEventListener('wheel', close, { passive: true })
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('wheel', close)
    }
  }, [hovered])

  // Event delegation: the root <div> listens once, and any element with `data-tip="key"`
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
    if (key.startsWith('sound:')) {
      const sound = SOUNDS.find((s) => `sound:${s.id}` === key)
      if (!sound) return null
      const isActive = activeSounds.includes(sound.id)
      return {
        icon: sound.icon,
        title: sound.label,
        badge: { label: isActive ? 'Playing' : 'Stopped', on: isActive },
        description: sound.description,
        hint: isActive ? 'Click to stop' : 'Click to play',
      }
    }
    switch (key) {
      case 'summary':
        return {
          icon: Volume2,
          title: 'Ambient Sounds',
          badge: {
            label: activeSounds.length > 0 ? 'Playing' : 'Silent',
            on: activeSounds.length > 0,
          },
          description: 'Background sounds to help you focus',
          rows: [
            { label: 'Active', value: `${activeSounds.length}/${SOUNDS.length}` },
            { label: 'Volume', value: volumeLabel },
          ],
        }
      case 'mute':
        return {
          icon: soundVolume === 0 ? Volume2 : VolumeX,
          title: soundVolume === 0 ? 'Unmute' : 'Mute',
          description: soundVolume === 0 ? 'Bring the sound back' : 'Silence every sound',
        }
      case 'volume':
        return {
          icon: soundVolume === 0 ? VolumeX : soundVolume < 0.5 ? Volume1 : Volume2,
          title: 'Volume',
          badge: { label: volumeLabel, on: soundVolume > 0 },
          description: 'Drag, or use the arrow keys',
          meter: volumePercent,
        }
      case 'status':
        return { icon: Info, title: 'Status', description: statusText }
      default:
        return null
    }
  }

  const tipItem = tipId ? buildTip(tipId) : null
  const tipOff = tipItem?.badge ? !tipItem.badge.on : false

  return (
    // @container: everything inside follows the card's own width, not the viewport.
    // w-full + min-w-0 give the container a real width (a container with no width collapses).
    <div
      className="@container flex h-full w-full min-w-0 flex-col gap-3"
      onMouseOver={handleOver}
      onMouseMove={handleMove}
      onMouseLeave={hideTip}
      onFocus={handleFocus}
      onBlur={hideTip}
    >
      {/* Header: title on the left (shrinks and gets "…"), count on the right (never shrinks) */}
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10">
            <Volume2 className="h-3.5 w-3.5 text-primary" aria-hidden />
          </div>
          <h3
            data-tip="summary"
            className="min-w-0 cursor-default truncate text-foreground"
            style={{ fontWeight: 600, fontSize: '0.9375rem' }}
          >
            Ambient Sounds
          </h3>
        </div>
        <span
          data-tip="summary"
          className="shrink-0 cursor-default whitespace-nowrap tabular-nums text-muted-foreground"
          style={{ fontSize: '0.72rem' }}
        >
          {activeSounds.length}/{SOUNDS.length}
          <span className="hidden @[12rem]:inline"> active</span>
        </span>
      </div>

      {/* Sounds list. The [&_…>div]:block! part undoes Radix's inner "display: table" wrapper,
          which otherwise lets long text push the cards wider than the area and kills "…". */}
      <ScrollArea className="h-25 w-full min-w-0 pr-2 md:h-38 lg:h-25 @[14rem]:pr-3 [&_[data-radix-scroll-area-viewport]>div]:block!">
        <div className="grid grid-cols-1 gap-2 p-0.5 pb-2 @[14rem]:grid-cols-2 @[26rem]:grid-cols-3">
          {SOUNDS.map((sound) => {
            const isActive = activeSounds.includes(sound.id)
            const Icon = sound.icon
            return (
              <motion.button
                key={sound.id}
                type="button"
                aria-pressed={isActive}
                whileTap={{ scale: 0.97 }}
                whileHover={{ y: -2, scale: 1.02, zIndex: 10 }}
                transition={{ type: 'spring', stiffness: 320, damping: 22 }}
                onClick={() => {
                  void unlockAmbientAudio().then(() => toggleSound(sound.id))
                }}
                data-tip={`sound:${sound.id}`}
                className={`relative flex w-full min-w-0 cursor-pointer touch-manipulation select-none items-center gap-2 rounded-lg border p-2 text-left transition-all ${FOCUS_RING} ${
                  isActive
                    ? 'border-primary/35 bg-primary/6 shadow-sm'
                    : 'border-border bg-card hover:bg-secondary/50'
                }`}
              >
                <div
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors ${isActive ? 'bg-primary/15' : 'bg-secondary'}`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 ${isActive ? 'text-primary' : 'text-muted-foreground'}`}
                    aria-hidden
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p
                    className={`truncate leading-tight ${isActive ? 'text-foreground' : 'text-muted-foreground'}`}
                    style={{ fontSize: '0.8rem', fontWeight: 500 }}
                  >
                    {sound.label}
                  </p>
                  <p
                    className="truncate text-muted-foreground leading-tight"
                    style={{ fontSize: '0.65rem' }}
                  >
                    {isActive ? 'Playing' : sound.description}
                  </p>
                </div>
              </motion.button>
            )
          })}
        </div>
      </ScrollArea>

      {/* Volume control */}
      <div className="mt-auto min-w-0 rounded-xl border border-border bg-secondary/40 px-3 py-2.5 @[16rem]:px-4 @[16rem]:py-3">
        <div className="flex min-w-0 items-center gap-2 @[16rem]:gap-3">
          <button
            type="button"
            aria-label={soundVolume === 0 ? 'Unmute' : 'Mute'}
            onClick={() => {
              void unlockAmbientAudio().then(() => {
                setSoundVolume(soundVolume === 0 ? prevVolumeRef.current : 0)
                playUiSound('toggle')
              })
            }}
            data-tip="mute"
            className={`shrink-0 cursor-pointer touch-manipulation rounded-sm text-muted-foreground transition-colors hover:text-foreground ${FOCUS_RING}`}
          >
            {soundVolume === 0 ? (
              <VolumeX className="h-4 w-4" aria-hidden />
            ) : soundVolume < 0.5 ? (
              <Volume1 className="h-4 w-4 text-primary" aria-hidden />
            ) : (
              <Volume2 className="h-4 w-4 text-primary" aria-hidden />
            )}
          </button>

          {/* The wrapper div carries the tooltip. Cursor: pointer on the track,
              open hand on the thumb, closed hand while dragging. */}
          <div data-tip="volume" className="group relative min-w-8 flex-1">
            <Slider
              min={0}
              max={1}
              step={0.05}
              value={[soundVolume]}
              aria-label="Volume"
              onPointerDown={() => {
                void unlockAmbientAudio()
              }}
              onValueChange={([v]) => {
                setSoundVolume(v)
                playVolumeTick(v)
              }}
              className="flex-1 cursor-pointer **:[[role=slider]]:cursor-grab **:[[role=slider]:active]:cursor-grabbing"
            />
          </div>

          {/* The % label is hidden on tiny cards to leave room for the slider (the tooltip has it) */}
          <span
            className="hidden w-9 shrink-0 cursor-default select-none text-right tabular-nums @[11rem]:block"
            style={{
              ...MONO_STYLE,
              fontSize: '0.75rem',
              color: 'var(--color-foreground)',
              fontWeight: 500,
            }}
          >
            {volumePercent}%
          </span>
        </div>

        <p
          data-tip="status"
          className={`mt-2 min-w-0 cursor-default truncate ${
            activeSounds.length === 0 ? 'text-muted-foreground' : 'text-primary/70'
          }`}
          style={{ fontSize: '0.7rem' }}
        >
          {statusText}
        </p>
      </div>

      {mounted &&
        tooltipsEnabled &&
        createPortal(
          // Outer element = position only; inner = fade/scale (separate transforms).
          <div
            ref={tipRef}
            role="tooltip"
            aria-hidden={!hovered}
            className="pointer-events-none fixed left-0 top-0 z-9999 w-56 max-w-[calc(100vw-1.5rem)] [@media(hover:none)]:hidden"
          >
            <div
              className={`origin-top-left rounded-lg border border-border bg-popover p-2.5 text-popover-foreground shadow-md transition-[opacity,scale] duration-150 ease-out motion-reduce:transition-none ${
                hovered && tipItem ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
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
                            className={`inline-flex shrink-0 items-center rounded-sm px-1 py-0.5 text-[10px] font-medium tabular-nums ${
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

                  {(tipItem.rows || tipItem.meter !== undefined) && (
                    <div className="mt-2.5 space-y-1 border-t border-border pt-2.5">
                      {tipItem.rows && (
                        <dl className="space-y-1">
                          {tipItem.rows.map((row) => (
                            <div
                              key={row.label}
                              className="flex items-baseline justify-between gap-3 text-xs"
                            >
                              <dt className="text-muted-foreground">{row.label}</dt>
                              <dd
                                className="font-semibold tabular-nums text-foreground"
                                style={MONO_STYLE}
                              >
                                {row.value}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      )}
                      {tipItem.meter !== undefined && (
                        <div className="h-1 overflow-hidden rounded-full bg-secondary">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{ width: `${tipItem.meter}%` }}
                          />
                        </div>
                      )}
                    </div>
                  )}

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
    </div>
  )
}
