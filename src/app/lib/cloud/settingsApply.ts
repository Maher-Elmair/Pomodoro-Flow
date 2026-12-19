// ─────────────────────────────────────────────────────────────────────────────
// One place that decides whether a settings snapshot from the server may
// overwrite the local store. Used by both the initial pull (sync.ts) and the
// realtime handler (realtime.ts) so they can never disagree.
//
// Rules (this is what stops the theme / volume flipping back and forth):
//  1. Local edits that are still waiting in the sync queue always win — they
//     are about to be pushed, so applying an older server copy would undo them.
//  2. Otherwise last-write-wins on `settingsUpdatedAt` (remoteSettingsWin).
//  3. A volume slider that is being dragged is never overwritten.
//  4. Nothing is written when the incoming values already match local state,
//     so identical echoes cause no re-render.
// ─────────────────────────────────────────────────────────────────────────────

import { useStore } from '@/app/stores/useStore'
import { isVolumeDragging } from '@/app/lib/volumeDrag'
import { readQueue } from './syncQueue'
import { remoteSettingsWin } from './settingsLww'
import type { PulledSettings } from './settingsSync'

export function hasPendingSettingsWrite(userId: string): boolean {
  try {
    return readQueue(userId).some(
      (o) => o.entity === 'setting' && !(o.payload as { timerOnly?: boolean } | null)?.timerOnly,
    )
  } catch {
    return false
  }
}

export function settingsPatchFromRemote(
  userId: string,
  pulled: PulledSettings,
): Record<string, unknown> | null {
  const local = useStore.getState()
  if (hasPendingSettingsWrite(userId)) return null
  if (!remoteSettingsWin(local.settingsUpdatedAt, pulled.settingsUpdatedAt)) return null

  const patch: Record<string, unknown> = {}
  if (JSON.stringify(pulled.settings) !== JSON.stringify(local.settings)) {
    // Keep device-local flags that the cloud row does not carry.
    patch.settings = { ...local.settings, ...pulled.settings }
  }
  if (pulled.dailyGoal !== undefined && pulled.dailyGoal !== local.dailyGoal)
    patch.dailyGoal = pulled.dailyGoal
  if (pulled.weeklyGoal !== undefined && pulled.weeklyGoal !== local.weeklyGoal)
    patch.weeklyGoal = pulled.weeklyGoal
  if (pulled.monthlyGoal !== undefined && pulled.monthlyGoal !== local.monthlyGoal)
    patch.monthlyGoal = pulled.monthlyGoal
  if (pulled.userName !== undefined && pulled.userName !== local.userName)
    patch.userName = pulled.userName
  if (
    pulled.soundVolume !== undefined &&
    pulled.soundVolume !== local.soundVolume &&
    !isVolumeDragging()
  )
    patch.soundVolume = pulled.soundVolume
  if (
    Object.keys(patch).length > 0 &&
    pulled.settingsUpdatedAt &&
    pulled.settingsUpdatedAt !== local.settingsUpdatedAt
  ) {
    patch.settingsUpdatedAt = pulled.settingsUpdatedAt
  }
  return Object.keys(patch).length > 0 ? patch : null
}
