
// PHASE-1 SEAM — local-only stub with the same public API as the real sync engine.
// Replaced by the real file from the TanStack project in phase 10.

export type SyncOpType = 'create' | 'update' | 'delete'
export type SyncEntity = 'task' | 'session' | 'cycle' | 'notification' | 'setting' | 'profile'

export type SyncStatus =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'pending'
  | 'error'
  | 'offline'
  | 'disabled'

export interface SyncStateSnapshot {
  status: SyncStatus
  lastSyncedAt: number | null
  pending: number
}

export type MigrationChoice = 'local' | 'cloud' | 'merge' | 'cancel'

export interface MigrationSnapshotInfo {
  updatedAt?: string | null
  hasData: boolean
  tasks?: number
  sessions?: number
}

export interface MigrationPreview {
  local: MigrationSnapshotInfo | null
  cloud: MigrationSnapshotInfo | null
}

const DISABLED: SyncStateSnapshot = {
  status: 'disabled',
  lastSyncedAt: null,
  pending: 0,
}

export function getSyncStatus(): SyncStateSnapshot {
  return DISABLED
}

export function subscribeSyncStatus(
  listener: (s: SyncStateSnapshot) => void,
): () => void {
  listener(DISABLED)
  return () => {}
}

export function isCloudSyncEnabled(): boolean {
  return false
}

export async function setCloudSyncEnabled(
  _value: boolean,
  _userId?: string | null,
): Promise<void> {
  void _value
  void _userId
}

export function enqueueOp(
  _entity: SyncEntity,
  _type: SyncOpType,
  _entityId: string,
  _payload: unknown,
): void {
  void _entity
  void _type
  void _entityId
  void _payload
}

export function enqueueTaskOp(
  _type: SyncOpType,
  _entityId: string,
  _payload: unknown,
): void {
  void _type
  void _entityId
  void _payload
}

export async function startSync(_userId?: string | null): Promise<void> {
  void _userId
}

export async function stopSync(): Promise<void> {}

export function setMigrationHandler(
  _handler: ((preview: MigrationPreview) => Promise<MigrationChoice>) | null,
): void {
  void _handler
}
