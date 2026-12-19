const DEVICE_KEY = 'focusflow:deviceId'

/**
 * Stable identifier of this browser profile. It lets a device recognise its own
 * writes (timer ownership, settings echo) when they come back from the server.
 *
 * Lives in its own module so stores can use it without importing the realtime layer,
 * which itself imports the stores.
 */
export function getDeviceId(): string {
  if (typeof window === 'undefined') return 'server'
  try {
    let id = window.localStorage.getItem(DEVICE_KEY)
    if (!id) {
      id =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
      window.localStorage.setItem(DEVICE_KEY, id)
    }
    return id
  } catch {
    // Storage is blocked: fall back to an id that is stable for this page load only.
    return (memoryId ??= `mem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`)
  }
}

let memoryId: string | undefined
