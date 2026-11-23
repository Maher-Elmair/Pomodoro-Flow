// Ambient sound playback from real recorded audio files (CC0 / public domain).
// Files are served from the app's own origin (`public/sounds/*.mp3`).

/** Local (same-origin) file for each ambient sound. */
export const SOUND_FILES: Record<string, string> = {
  rain: '/sounds/rain.mp3',
  forest: '/sounds/forest.mp3',
  coffee: '/sounds/coffee.mp3',
  noise: '/sounds/noise.mp3',
  ocean: '/sounds/ocean.mp3',
  fire: '/sounds/fire.mp3',
  birds: '/sounds/birds.mp3',
  pink: '/sounds/pink.mp3',
  train: '/sounds/train.mp3',
  crickets: '/sounds/crickets.mp3',
  meadow: '/sounds/meadow.mp3',
  valley: '/sounds/valley.mp3',
}

// Per-sound loudness trim. All files are loudness-normalised to -20 LUFS, so
// these are gentle character adjustments rather than large corrections.
const BASE_GAIN: Record<string, number> = {
  rain: 0.9,
  forest: 0.9,
  coffee: 1.0,
  noise: 0.55,
  ocean: 0.9,
  fire: 1.1,
  birds: 0.85,
  pink: 0.6,
  train: 0.85,
  crickets: 0.9,
  meadow: 0.9,
  valley: 0.9,
}

export interface SoundInstance {
  master: GainNode
  baseGain: number
  cleanup: () => void
  scheduled: number[]
}

const bufferCache = new Map<string, Promise<AudioBuffer>>()
// Usage tracking for P-27 measurement (read-only; no automatic eviction)
// Call getBufferCacheStats() to inspect memory/usage in dev/tools
const bufferUsage = new Map<string, { lastUsedAt: number; uses: number }>()

export function getBufferCacheStats() {
  const entries = Array.from(bufferCache.keys()).map((id) => {
    const u = bufferUsage.get(id)
    return {
      id,
      lastUsedAt: u?.lastUsedAt ?? 0,
      uses: u?.uses ?? 0,
      cached: bufferCache.has(id),
    }
  })
  return {
    size: bufferCache.size,
    entries,
  }
}

async function fetchAudio(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Failed to load ambient sound: ${url}`)
  return res.arrayBuffer()
}

function loadBuffer(ctx: AudioContext, id: string): Promise<AudioBuffer> {
  const cached = bufferCache.get(id)
  if (cached) {
    const u = bufferUsage.get(id)
    if (u) {
      u.lastUsedAt = Date.now()
      u.uses += 1
    } else {
      bufferUsage.set(id, { lastUsedAt: Date.now(), uses: 1 })
    }
    return cached
  }
  const local = SOUND_FILES[id]
  if (!local) throw new Error(`Unknown ambient sound: ${id}`)
  const p = fetchAudio(local)
    .then((buf) => ctx.decodeAudioData(buf))
    .catch((err) => {
      bufferCache.delete(id)
      bufferUsage.delete(id)
      throw err
    })
  bufferCache.set(id, p)
  bufferUsage.set(id, { lastUsedAt: Date.now(), uses: 1 })
  return p
}

/** Loads the recording for `id` and starts it as a seamless loop. */
export async function createSoundInstance(
  ctx: AudioContext,
  id: string,
  volume: number,
): Promise<SoundInstance | null> {
  if (!SOUND_FILES[id]) return null
  if (ctx.state === 'closed') return null
  const buffer = await loadBuffer(ctx, id)
  if (ctx.state !== 'running') return null
  const baseGain = BASE_GAIN[id] ?? 0.8

  const master = ctx.createGain()
  // Short fade-in avoids a click when the loop starts.
  master.gain.setValueAtTime(0.0001, ctx.currentTime)
  master.gain.linearRampToValueAtTime(Math.max(0.0001, volume * baseGain), ctx.currentTime + 0.35)
  master.connect(ctx.destination)

  const src = ctx.createBufferSource()
  src.buffer = buffer
  src.loop = true
  src.connect(master)
  src.start()

  return {
    master,
    baseGain,
    scheduled: [],
    cleanup: () => {
      try {
        src.stop()
      } catch {
        /* node already stopped — safe to ignore */
      }
      try {
        src.disconnect()
      } catch {
        /* node already disconnected — safe to ignore */
      }
    },
  }
}
