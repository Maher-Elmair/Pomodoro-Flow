import type { SyncStatus } from './sync'

/** Status values produced by a flush pass. */
export type FlushStatus = Extract<SyncStatus, 'error' | 'pending' | 'synced' | 'offline'>

/**
 * Decide the status after one flush pass:
 * - `error`: at least one op failed hard (and is backing off).
 * - `pending`: nothing failed, but work remains queued — either deferred while
 *   waiting for a dependency (e.g. a session whose task create has not reached
 *   the server yet) or enqueued mid-pass.
 * - `synced` / `offline`: the queue drained and reachability is as expected.
 *
 * A deferred op must never look "synced": the UI would claim data reached the
 * server while the op is still queued locally.
 */
export function computeSyncStatusAfterFlush(
  failed: boolean,
  blockedByDependency: boolean,
  online: boolean,
  pending = 0,
): FlushStatus {
  if (failed) return 'error'
  if (blockedByDependency || pending > 0) return 'pending'
  return online ? 'synced' : 'offline'
}
