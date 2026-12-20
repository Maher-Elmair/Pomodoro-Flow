// Lightweight WebAudio UI sound helper. No external assets.
import { sessionEndSoundChoice } from '../domain/pomodoro/sessionEndSound.rules'
import type { TimerMode } from '../domain/pomodoro/timer.types'
import { useStore } from '../stores/useStore'

export type SoundName =
  | 'start'
  | 'pause'
  | 'reset'
  | 'taskAdd'
  | 'taskDone'
  | 'taskDelete'
  | 'taskArchive'
  | 'taskRestore'
  | 'modeSwitch'
  | 'focusOn'
  | 'focusOff'
  | 'sessionComplete'
  | 'notify'
  | 'toggle'
  | 'hover'
  | 'click'
  | 'cancel'

const AUTO_SOUND_WINDOW_MS = 250
let lastSoundAt = 0
let ctx: AudioContext | null = null
function getCtx(): AudioContext | null {
  try {
    if (!ctx)
      ctx = new (
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      )()
    // A context starts suspended until a real user gesture, and the browser can suspend it
    // again later (idle tab, Safari "interrupted"). Without a resume the sound is lost.
    if (ctx.state !== 'running') void ctx.resume().catch(() => {})
    return ctx
  } catch {
    return null
  }
}

// Menus open on pointerdown, which is not a user activation for touch input, so the first
// sound could be created while the context is still locked. Unlock it on the first gesture.
if (typeof window !== 'undefined') {
  const events = ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'] as const
  const unlock = () => {
    getCtx()
    if (ctx && ctx.state === 'running')
      events.forEach((e) => window.removeEventListener(e, unlock, true))
  }
  events.forEach((e) => window.addEventListener(e, unlock, { capture: true, passive: true }))
}

function tone(
  freq: number,
  duration = 0.12,
  type: OscillatorType = 'sine',
  gainVal = 0.18,
  delay = 0,
) {
  const c = getCtx()
  if (!c) return
  const t0 = c.currentTime + delay
  const osc = c.createOscillator()
  const g = c.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, t0)
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(gainVal, t0 + 0.01)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration)
  osc.connect(g)
  g.connect(c.destination)
  osc.start(t0)
  osc.stop(t0 + duration + 0.02)
}

function noiseBurst(duration = 0.08, gainVal = 0.08, filterFreq = 2000) {
  const c = getCtx()
  if (!c) return
  const t0 = c.currentTime
  const bufferSize = Math.max(1, Math.floor(c.sampleRate * duration))
  const buffer = c.createBuffer(1, bufferSize, c.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < bufferSize; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize)
  const src = c.createBufferSource()
  src.buffer = buffer
  const filter = c.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.value = filterFreq
  const g = c.createGain()
  g.gain.setValueAtTime(gainVal, t0)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration)
  src.connect(filter)
  filter.connect(g)
  g.connect(c.destination)
  src.start(t0)
  src.stop(t0 + duration + 0.02)
}

/** Volume tick — pitch + loudness scale with the current volume level (0..1). */
export function playVolumeTick(level: number) {
  try {
    const s = useStore.getState().settings
    if (!s.uiSoundsEnabled) return
  } catch {
    return
  }
  const clamped = Math.max(0, Math.min(1, level))
  // Pitch sweeps 320Hz (mute) → 1200Hz (full). Gain scales with level too.
  const freq = 320 + clamped * 880
  const gain = 0.05 + clamped * 0.18
  tone(freq, 0.08, 'sine', gain)
}

/** Simple session-end alert when only "Sound alerts" is on (no UI jingle). */
function playSessionAlertTone() {
  tone(880, 0.8, 'sine', 0.3)
}

/** Single entry for timer completion — respects soundEnabled + uiSoundsEnabled. */
export function playSessionEndSound(
  mode: TimerMode,
  settings: { soundEnabled: boolean; uiSoundsEnabled: boolean },
): void {
  switch (sessionEndSoundChoice(mode, settings)) {
    case 'ui-complete':
      playUiSound('sessionComplete')
      break
    case 'ui-notify':
      playUiSound('notify')
      break
    case 'alert':
      playSessionAlertTone()
      break
    case 'none':
      break
  }
}

/**
 * Sound for interactions that have no explicit call (any button, any dialog or sheet opening).
 * It stays silent when a sound just played, so an explicit sound is never doubled.
 */
export function playAutoSound(name: 'click' | 'cancel') {
  if (performance.now() - lastSoundAt < AUTO_SOUND_WINDOW_MS) return
  playUiSound(name)
}

export function playUiSound(name: SoundName) {
  try {
    const s = useStore.getState().settings
    if (!s.uiSoundsEnabled) return
    // Per-category toggles (optional, default on)
    if (name === 'hover' && s.hoverSoundsEnabled === false) return
  } catch {
    return
  }
  lastSoundAt = performance.now()
  switch (name) {
    case 'start':
      tone(660, 0.1, 'sine', 0.18)
      tone(990, 0.12, 'sine', 0.14, 0.07)
      break
    case 'pause':
      tone(520, 0.1, 'sine', 0.16)
      tone(390, 0.12, 'sine', 0.14, 0.07)
      break
    case 'reset':
      tone(440, 0.08, 'triangle', 0.14)
      break
    case 'taskAdd':
      tone(880, 0.08, 'sine', 0.14)
      tone(1175, 0.06, 'sine', 0.1, 0.05)
      break
    case 'taskDone':
      tone(784, 0.1, 'sine', 0.16)
      tone(1175, 0.14, 'sine', 0.14, 0.08)
      break
    case 'taskDelete':
      tone(330, 0.06, 'triangle', 0.12)
      tone(220, 0.1, 'triangle', 0.12, 0.05)
      break
    case 'taskArchive':
      tone(523, 0.06, 'sine', 0.12)
      tone(392, 0.1, 'sine', 0.1, 0.05)
      break
    case 'taskRestore':
      tone(523, 0.06, 'sine', 0.12)
      tone(784, 0.08, 'sine', 0.12, 0.05)
      break
    case 'modeSwitch':
      tone(700, 0.05, 'sine', 0.12)
      tone(900, 0.06, 'sine', 0.12, 0.04)
      break
    case 'focusOn':
      tone(440, 0.08, 'sine', 0.14)
      tone(660, 0.1, 'sine', 0.14, 0.06)
      tone(880, 0.14, 'sine', 0.12, 0.13)
      break
    case 'focusOff':
      tone(880, 0.08, 'sine', 0.14)
      tone(660, 0.1, 'sine', 0.14, 0.06)
      tone(440, 0.12, 'sine', 0.12, 0.13)
      break
    case 'sessionComplete':
      tone(523, 0.12, 'sine', 0.16)
      tone(659, 0.12, 'sine', 0.16, 0.1)
      tone(784, 0.16, 'sine', 0.16, 0.2)
      tone(1046, 0.2, 'sine', 0.16, 0.32)
      break
    case 'notify':
      tone(988, 0.08, 'sine', 0.14)
      tone(1318, 0.1, 'sine', 0.12, 0.06)
      break
    case 'toggle':
      tone(700, 0.05, 'sine', 0.1)
      break
    case 'hover':
      noiseBurst(0.04, 0.025, 1600)
      break
    // One shared click for every navigation, tab, select and dialog action.
    case 'click':
      tone(820, 0.04, 'sine', 0.1)
      break
    // One shared sound for cancel, close and rejected input.
    case 'cancel':
      tone(440, 0.06, 'sine', 0.1)
      break
  }
}

// ── Automatic click sound ─────────────────────────────────────────────────────
// Every pressable control sounds the same without each call site having to remember it.
// Runs in the bubble phase on window, after React handlers, so an explicit sound played by
// the handler wins and this one is skipped. Opt out with `data-silent` on the element
// or any ancestor.

const PRESSABLE =
  'button, a[href], summary, [role="button"], [role="menuitem"], [role="tab"], [role="switch"], [role="checkbox"], [role="option"]'
const DISMISS_LABEL = /\b(close|cancel|dismiss|discard)\b/i

if (typeof window !== 'undefined') {
  window.addEventListener('click', (e) => {
    if (!e.isTrusted || !(e.target instanceof Element)) return
    const el = e.target.closest(PRESSABLE)
    if (!el || el.closest('[data-silent]')) return
    if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return
    const label = `${el.getAttribute('aria-label') ?? ''} ${el.textContent ?? ''}`
    playAutoSound(DISMISS_LABEL.test(label) ? 'cancel' : 'click')
  })
}
