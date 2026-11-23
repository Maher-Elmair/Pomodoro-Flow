const TAB_KEY = 'focusflow:tabId'

/** Stable id for this browser tab (sessionStorage — unique per tab). */
export function getTabId(): string {
  if (typeof window === 'undefined') return 'server'
  try {
    let id = window.sessionStorage.getItem(TAB_KEY)
    if (!id) {
      id =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
      window.sessionStorage.setItem(TAB_KEY, id)
    }
    return id
  } catch {
    return 'tab-unknown'
  }
}
