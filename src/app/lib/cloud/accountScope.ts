// ─────────────────────────────────────────────────────────────────────────────
// Account scope — binds the device-wide store to the signed-in account.
//
// Two keys matter:
//  • `focusflow-storage` — the Zustand store (tasks, history, settings, …).
//  • `focusflow:lastUserId` — the account that currently owns that state.
//
// Invariants:
//  1. A different account signing in never inherits (or uploads) the previous
//     account's local rows as-is. If the device still holds that data (the user chose
//     "keep my data" when signing out), the user is asked: import it as new rows of
//     this account, or remove it from the device. It is never dropped silently.
//  2. Guest data (no owner tag) is only merged into an account after the user
//     explicitly accepts it in `MigrationDialog`.
//
// Guest-import flow (P-02 / MigrationDialog):
//  • App mounts `MigrationDialog`, which registers `setMigrationHandler`.
//  • On sign-in, `startSync` awaits `prepareLocalScopeForUser` before pull/flush.
//  • If `decideLocalScope` → 'ask' (guest data) or 'ask-foreign' (data kept from another
//    account), the handler opens the dialog; choices:
//      merge/local → keep the rows (foreign rows get new ids) and sync;
//      cloud → remove the device copy, then pull; cancel → abort sync (data stays on
//      the device, `activeUserId` never set).
//  3. Sign-out never deletes guest data; device-only data (sync disabled) is
//     kept and stays tagged to its owner, so a different account can't upload it
//     without the user's explicit choice.
// ─────────────────────────────────────────────────────────────────────────────

import { resetLocalState, useRootStore } from '@/app/stores/rootStore'
import { selectQuotesData, useQuotesStore } from '@/app/stores/useQuotesStore'
import { rekeyQuotesData } from '@/app/domain/quotes/quotes.rules'
import { canClaimDevice, decideLocalScope, decideSignedOut } from './accountScope.rules'
import { rekeyLocalRows, sessionCreatePayload } from './rekey.rules'
import { enqueue, queueSize, writeQueue } from './syncQueue'
import { newUuid } from '../uuid'

export type MigrationChoice = 'local' | 'cloud' | 'merge' | 'cancel'

export interface MigrationSnapshotInfo {
  updatedAt?: string | null
  hasData: boolean
  tasks?: number
  sessions?: number
  quotes?: number
}

export interface MigrationPreview {
  local: MigrationSnapshotInfo | null
  cloud: MigrationSnapshotInfo | null
  /** Where the device data comes from: a guest, or another account kept at sign-out. */
  source?: 'guest' | 'other-account'
  /** Changes of the other account that never reached its cloud (lost if removed). */
  unsentChanges?: number
}

type MigrationHandler = ((preview: MigrationPreview) => Promise<MigrationChoice>) | null

const LAST_USER_KEY = 'focusflow:lastUserId'

let migrationHandler: MigrationHandler = null

// ── Sign-out choice ──────────────────────────────────────────────────────────────────
// The sign-out dialog records what the user picked right before calling
// supabase.auth.signOut(); the auth listener in App.tsx then calls handleSignedOut,
// which reads (and clears) it. No choice recorded = nobody was asked (session expired,
// signed out in another tab) = keep the data.
export type SignOutChoice = 'keep' | 'remove'

let pendingSignOutChoice: SignOutChoice = 'keep'

export function setPendingSignOutChoice(choice: SignOutChoice): void {
  pendingSignOutChoice = choice
}

export function setMigrationHandler(handler: MigrationHandler): void {
  migrationHandler = handler
}

export function getLastUserId(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(LAST_USER_KEY)
  } catch {
    return null
  }
}

export function rememberUserId(userId: string | null): void {
  if (typeof window === 'undefined') return
  try {
    if (userId) window.localStorage.setItem(LAST_USER_KEY, userId)
    else window.localStorage.removeItem(LAST_USER_KEY)
  } catch {
    /* storage unavailable — isolation still applies for this session */
  }
}

/** Counts from the local store; used to size the guest-import prompt. */
export function localDataSnapshot(): MigrationSnapshotInfo {
  const state = useRootStore.getState()
  const tasks = state.tasks.length
  const sessions = state.sessionHistory.length
  // Quotes the user wrote count as data too: they must not enter an account unasked
  const quotes = useQuotesStore.getState().customQuotes.length
  return {
    hasData:
      tasks > 0 ||
      sessions > 0 ||
      quotes > 0 ||
      state.dailyHistory.length > 0 ||
      state.totalSessions > 0,
    tasks,
    sessions,
    quotes,
  }
}

/** Turn this device's rows into brand-new rows (new ids) so another account can own them. */
function rekeyDeviceData(): void {
  const state = useRootStore.getState()
  const rows = rekeyLocalRows(
    {
      tasks: state.tasks,
      sessionHistory: state.sessionHistory,
      activeTaskId: state.activeTaskId,
      pendingTaskSwitch: state.pendingTaskSwitch,
    },
    newUuid,
  )
  useRootStore.setState({
    ...rows,
    // The previous account's running cycle and notification feed do not carry over
    currentCycleId: null,
    notifications: [],
  })
  useQuotesStore.setState(rekeyQuotesData(selectQuotesData(useQuotesStore.getState()), newUuid))
}

/**
 * Finished sessions that only exist in this device's history are not uploaded by the
 * task/quote merge. Queue them so they count in the account's statistics too.
 */
function queueDeviceSessions(userId: string): void {
  const state = useRootStore.getState()
  const taskIds = new Set(state.tasks.map((t) => t.id))
  for (const item of state.sessionHistory) {
    enqueue(userId, {
      entity: 'session',
      type: 'create',
      entityId: item.id,
      payload: sessionCreatePayload(item, taskIds),
      clientUpdatedAt: item.completedAt,
    })
  }
}

/**
 * Prepare the device store for `userId` before the sync pass pulls/merges.
 *
 * Returns 'proceed' when the caller may start syncing, or 'abort' when the
 * user chose to keep local data out of the account for now (or the sign-in was
 * superseded while the prompt was open — `isCurrent` turns false).
 */
export async function prepareLocalScopeForUser(
  userId: string,
  isCurrent: () => boolean = () => true,
): Promise<'proceed' | 'abort'> {
  const previousOwner = getLastUserId()
  const decision = decideLocalScope({
    lastUserId: previousOwner,
    currentUserId: userId,
    hasLocalData: localDataSnapshot().hasData,
  })

  if (decision === 'reset') {
    // Nothing the user wrote, only the previous account's preferences: never carry
    // them into this account.
    resetLocalState()
    return 'proceed'
  }
  if (decision === 'keep') return 'proceed'

  // Data on this device that this account does not own: importing it is an explicit choice.
  const handler = migrationHandler
  if (!handler) return 'abort'

  const foreign = decision === 'ask-foreign' && previousOwner !== null
  let choice: MigrationChoice = 'cancel'
  try {
    choice = await handler({
      local: localDataSnapshot(),
      cloud: null,
      source: foreign ? 'other-account' : 'guest',
      unsentChanges: foreign && previousOwner ? queueSize(previousOwner) : 0,
    })
  } catch {
    choice = 'cancel'
  }

  // The user signed out (or switched) while the prompt was open: do nothing destructive.
  if (!isCurrent()) return 'abort'
  if (choice === 'cancel') return 'abort'

  if (choice === 'cloud') {
    // Explicit consent to remove the device's copy. The owner's cloud rows are untouched.
    resetLocalState()
    if (foreign && previousOwner) writeQueue(previousOwner, [])
    return 'proceed'
  }

  // 'merge' / 'local': keep the rows. Another account's rows become copies with new ids;
  // its leftover queue must never be sent (it describes rows that no longer exist here).
  if (foreign && previousOwner) {
    rekeyDeviceData()
    writeQueue(previousOwner, [])
  }
  queueDeviceSessions(userId)
  return 'proceed'
}

/**
 * Called when a previously signed-in account becomes signed out.
 *
 * The user decides in the sign-out dialog:
 *  • keep   — the data stays on this device, still tagged to the account, so signing
 *             back in merges it. Changes made meanwhile are queued for that account.
 *             A different account that signs in is asked what to do with it
 *             (import as copies, or remove from the device) — it is never uploaded
 *             as-is and never dropped without asking.
 *  • remove — (needs cloud sync, so a cloud copy exists) the device is reset and
 *             becomes a clean guest device. The account's data is never deleted
 *             from the cloud and returns on the next sign-in.
 * With sync off the rows exist only here, so they are always kept.
 */
export function handleSignedOut(previousUserId: string, cloudSyncEnabled: boolean): void {
  const choice = pendingSignOutChoice
  pendingSignOutChoice = 'keep'
  const decision = decideSignedOut({
    lastUserId: getLastUserId(),
    previousUserId,
    cloudSyncEnabled,
    removeLocalData: choice === 'remove',
  })
  if (decision !== 'reset') return
  resetLocalState()
  rememberUserId(null)
}

/**
 * Sign-in while cloud sync is off: tag an empty device to this account so its
 * device-only rows are not mistaken for guest data later. Untagged guest rows
 * are left alone (they require the explicit import prompt), and data already
 * tagged to another account keeps that tag so enabling sync later purges it
 * before any upload.
 */
export function claimDeviceForUser(userId: string): void {
  if (!canClaimDevice(getLastUserId(), localDataSnapshot().hasData)) return
  rememberUserId(userId)
}
