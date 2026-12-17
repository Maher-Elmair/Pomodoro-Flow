/** Last-write-wins for user settings. Equal timestamps prefer remote (already echoed locally). */
export function remoteSettingsWin(
  localUpdatedAt: string | null | undefined,
  remoteUpdatedAt: string | null | undefined,
): boolean {
  const local = localUpdatedAt ? Date.parse(localUpdatedAt) : 0
  const remote = remoteUpdatedAt ? Date.parse(remoteUpdatedAt) : 0
  const localMs = Number.isFinite(local) ? local : 0
  const remoteMs = Number.isFinite(remote) ? remote : 0
  if (remoteMs === 0) return localMs === 0
  if (localMs === 0) return true
  return remoteMs >= localMs
}
