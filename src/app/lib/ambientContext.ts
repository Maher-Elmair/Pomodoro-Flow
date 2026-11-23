/** Shared Web Audio context for ambient loops (BackgroundSounds). */

let ctx: AudioContext | null = null
let resumePromise: Promise<boolean> | null = null

export function getAmbientAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  if (ctx?.state === 'closed') ctx = null
  if (!ctx) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return null
    ctx = new Ctx()
  }
  return ctx
}

export function isAmbientAudioRunning(): boolean {
  return ctx?.state === 'running'
}

/** Call from a user gesture (click/tap/key). Resolves true when audio may start. */
export async function unlockAmbientAudio(): Promise<boolean> {
  const c = getAmbientAudioContext()
  if (!c) return false
  if (c.state === 'running') return true
  if (c.state === 'closed') return false
  if (!resumePromise) {
    resumePromise = c
      .resume()
      .then(() => c.state === 'running')
      .catch(() => false)
      .finally(() => {
        resumePromise = null
      })
  }
  return resumePromise
}
