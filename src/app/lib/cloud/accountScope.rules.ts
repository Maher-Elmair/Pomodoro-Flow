// ─────────────────────────────────────────────────────────────────────────────
// Account-scope rules (pure)
//
// The app store is device-wide (`focusflow-storage`), while the sync queue is
// per user (`focusflow:syncQueue:<userId>`). These rules decide when the
// device-wide state must be dropped before it can be pulled/uploaded for a
// different account. Kept free of storage/React so they are easy to test.
// ─────────────────────────────────────────────────────────────────────────────

export interface LocalScopeInput {
  /** Last account that owned the local state, or null for guest data. */
  lastUserId: string | null
  /** Account that has just signed in. */
  currentUserId: string
  /** Whether the store currently holds user-authored rows. */
  hasLocalData: boolean
}

/**
 * 'reset'       — the device state belongs to another account but holds nothing the user
 *                 wrote (only defaults/preferences): drop it before pull.
 * 'ask'         — untagged guest data: ask the user before importing it.
 * 'ask-foreign' — data kept from ANOTHER account (the user chose "keep my data" when
 *                 signing out of it): ask whether to import it here or remove it.
 *                 Silently deleting it would be data loss the user never agreed to.
 * 'keep'        — empty device or data already owned by this account.
 */
export type LocalScopeDecision = 'reset' | 'ask' | 'ask-foreign' | 'keep'

export function decideLocalScope({
  lastUserId,
  currentUserId,
  hasLocalData,
}: LocalScopeInput): LocalScopeDecision {
  if (lastUserId && lastUserId !== currentUserId) return hasLocalData ? 'ask-foreign' : 'reset'
  if (!lastUserId && hasLocalData) return 'ask'
  return 'keep'
}

export interface SignOutScopeInput {
  /** Last account tagged on the device at sign-out time. */
  lastUserId: string | null
  /** Account that was signed in. */
  previousUserId: string
  /** Whether cloud sync was on while that account was in use. */
  cloudSyncEnabled: boolean
  /**
   * What the user chose in the sign-out dialog. Only an explicit "remove from this
   * device" clears anything; an expired session or a sign-out from another tab
   * never asked, so it keeps the data.
   */
  removeLocalData: boolean
}

/**
 * 'reset' — the user asked to remove the device copy AND the cloud holds it
 *           (sync was on): clear the device state. The cloud is never touched.
 * 'keep'  — everything else: data is kept on the device, still tagged to its
 *           account so a different account can never inherit or upload it.
 */
export type SignOutScopeDecision = 'reset' | 'keep'

export function decideSignedOut({
  lastUserId,
  previousUserId,
  cloudSyncEnabled,
  removeLocalData,
}: SignOutScopeInput): SignOutScopeDecision {
  // Untagged data is guest data — a sign-out must not touch it.
  if (lastUserId !== previousUserId) return 'keep'
  // Without cloud sync this device holds the only copy: never destroy it.
  return removeLocalData && cloudSyncEnabled ? 'reset' : 'keep'
}

/**
 * Whether a sign-in may tag an untagged device as belonging to this account
 * while cloud sync is off. An empty device is safe to claim; a device that
 * already holds guest rows must stay untagged so those rows can only enter an
 * account through the explicit import prompt.
 */
export function canClaimDevice(lastUserId: string | null, hasLocalData: boolean): boolean {
  return lastUserId === null && !hasLocalData
}

export interface QueueOwnerInput {
  /** The account whose sync is running, if any. */
  activeUserId: string | null
  /** Whether cloud sync is switched on. */
  syncEnabled: boolean
  /** An account is signing in and its import prompt is still open. */
  signInPending: boolean
  /** The account that owns the device's data (kept at sign-out), if any. */
  deviceOwnerId: string | null
}

/**
 * Whose sync queue a local change goes into, or null when it only stays on the device.
 *  • signed in            → that account.
 *  • signed out, synced   → the account that still owns the device's data: edits made
 *    after "sign out, keep my data" are saved and uploaded when it signs in again.
 *  • guest, sync off, or a sign-in prompt is open → nobody (the sign-in merge handles it).
 */
export function decideQueueOwner({
  activeUserId,
  syncEnabled,
  signInPending,
  deviceOwnerId,
}: QueueOwnerInput): string | null {
  if (!syncEnabled) return null
  if (activeUserId) return activeUserId
  if (signInPending) return null
  return deviceOwnerId
}
