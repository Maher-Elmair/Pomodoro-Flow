// PHASE-1 SEAM — only what the store needs. The real Realtime manager arrives in phase 10.
const DEVICE_KEY = 'focusflow:deviceId'

export function getDeviceId(): string {
  if (typeof window === 'undefined') return 'server'
  let id = window.localStorage.getItem(DEVICE_KEY)
  if (!id) {
    id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    window.localStorage.setItem(DEVICE_KEY, id)
  }
  return id
}

// Local-only build: this device always owns its timer, nothing to reset.
export function markLocalTimerOwner(): void {}