import { beforeEach, describe, expect, it, vi } from 'vitest'

// End-to-end through the real sync engine: edits made while signed out must reach the
// server when the same account signs in again (the "other device never changed" bug).

type Row = Record<string, unknown>
const fake = vi.hoisted(() => {
  const state = {
    tables: {} as Record<string, Row[]>,
    writes: [] as { table: string; kind: string; payload?: Row; filters: Row }[],
  }
  const from = (table: string) => {
    let mode: 'select' | 'update' | 'delete' = 'select'
    let payload: Row | undefined
    const filters: Row = {}
    const rows = () =>
      (state.tables[table] ?? []).filter((r) =>
        Object.entries(filters).every(([k, v]) => r[k] === v),
      )
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (k: string, v: unknown) => {
        filters[k] = v
        return b
      },
      order: () => b,
      range: () => b,
      limit: () => b,
      in: () => b,
      gte: () => b,
      lte: () => b,
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      update: (p: Row) => {
        mode = 'update'
        payload = p
        return b
      },
      delete: () => {
        mode = 'delete'
        return b
      },
      upsert: async (row: Row) => {
        state.writes.push({ table, kind: 'upsert', payload: row, filters: {} })
        return { error: null }
      },
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => {
        if (mode !== 'select') {
          state.writes.push({ table, kind: mode, payload, filters: { ...filters } })
          return Promise.resolve({ data: null, error: null }).then(ok, bad)
        }
        return Promise.resolve({ data: rows(), error: null }).then(ok, bad)
      },
    }
    return b
  }
  return { state, from }
})

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: fake.from, rpc: async () => ({ data: null, error: null }) },
}))
vi.mock('../../src/app/lib/cloud/realtime', () => ({
  startRealtime: async () => {},
  stopRealtime: () => {},
  markLocalEcho: () => {},
  getDeviceId: () => 'device-1',
  markTimerSnapshotSeen: () => {},
}))
vi.mock('../../src/app/lib/cloud/supabaseHealth', () => ({
  startHealthMonitor: () => {},
  getSupabaseHealth: () => 'available',
  subscribeSupabaseHealth: () => () => {},
}))

class MemoryStorage {
  private data = new Map<string, string>()
  getItem(k: string) {
    return this.data.get(k) ?? null
  }
  setItem(k: string, v: string) {
    this.data.set(k, String(v))
  }
  removeItem(k: string) {
    this.data.delete(k)
  }
  clear() {
    this.data.clear()
  }
}
const storage = new MemoryStorage()
vi.stubGlobal('window', {
  localStorage: storage,
  addEventListener: () => {},
  removeEventListener: () => {},
})
vi.stubGlobal('document', {
  addEventListener: () => {},
  removeEventListener: () => {},
  visibilityState: 'visible',
})

const { useRootStore } = await import('../../src/app/stores/rootStore')
const sync = await import('../../src/app/lib/cloud/sync')
const { readQueue, writeQueue } = await import('../../src/app/lib/cloud/syncQueue')
const { writeSyncedTaskIds } = await import('../../src/app/lib/cloud/syncedTaskIds')

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const T1 = '11111111-1111-4111-8111-111111111111'
const OLD = '2026-12-10T09:00:00.000Z'

const serverRow = {
  id: T1,
  user_id: USER,
  title: 'Write report',
  description: null,
  notes: null,
  status: 'pending',
  priority: 'medium',
  category: null,
  estimated_pomodoros: 2,
  completed_pomodoros: 0,
  completed_at: null,
  archived_at: null,
  position: 0,
  created_at: OLD,
  updated_at: OLD,
}

function seedDevice(owner: string | null) {
  storage.clear()
  if (owner) storage.setItem('focusflow:lastUserId', owner)
  writeSyncedTaskIds(USER, [T1])
  fake.state.tables = { tasks: [{ ...serverRow }] }
  fake.state.writes = []
  useRootStore.setState({
    tasks: [
      {
        id: T1,
        title: 'Write report',
        priority: 'medium',
        status: 'pending',
        estimatedPomodoros: 2,
        completedPomodoros: 0,
        createdAt: OLD,
        updatedAt: OLD,
      },
    ] as never,
    activeTaskId: null,
  })
}

const taskWrites = () => fake.state.writes.filter((w) => w.table === 'tasks')

describe('edits made while signed out', () => {
  beforeEach(async () => {
    await sync.stopSync()
    seedDevice(USER)
  })

  it('are queued for the account that owns the device, and reach the server at the next sign-in', async () => {
    // Signed out (no active user). The user edits the task.
    useRootStore.getState().updateTask(T1, { title: 'Write the final report', status: 'active' })

    expect(readQueue(USER)).toHaveLength(1)
    expect(readQueue(USER)[0]).toMatchObject({ entity: 'task', type: 'update', entityId: T1 })

    await sync.startSync(USER)

    const updates = taskWrites().filter((w) => w.kind === 'update')
    expect(updates).toHaveLength(1)
    expect(updates[0].payload).toMatchObject({
      title: 'Write the final report',
      status: 'in_progress',
    })
    expect(updates[0].filters).toMatchObject({ id: T1, user_id: USER })
    expect(readQueue(USER)).toEqual([])
    // and the local copy kept the edit
    expect(useRootStore.getState().tasks[0]).toMatchObject({ title: 'Write the final report' })
  })

  it('a delete made while signed out is sent, and the task does not flash back from the server', async () => {
    useRootStore.getState().deleteTask(T1)
    await sync.startSync(USER)

    expect(taskWrites().filter((w) => w.kind === 'delete')).toHaveLength(1)
    expect(useRootStore.getState().tasks).toEqual([])
  })

  it('a task added while signed out is created on the server', async () => {
    useRootStore
      .getState()
      .addTask({ title: 'New one', priority: 'low', estimatedPomodoros: 1 } as never)
    await sync.startSync(USER)
    const creates = taskWrites().filter((w) => w.kind === 'upsert')
    expect(creates.map((w) => w.payload?.title)).toContain('New one')
  })

  it('an older edit that was never queued (made before this fix) is repaired by the pull and pushed whole', async () => {
    // No queue at all: only the local row is newer than the server's.
    useRootStore.setState({
      tasks: [
        {
          id: T1,
          title: 'Edited long ago',
          description: 'with details',
          priority: 'high',
          status: 'active',
          estimatedPomodoros: 3,
          completedPomodoros: 1,
          createdAt: OLD,
          updatedAt: '2026-12-11T09:00:00.000Z',
        },
      ] as never,
    })
    expect(readQueue(USER)).toEqual([])

    await sync.startSync(USER)

    const updates = taskWrites().filter((w) => w.kind === 'update')
    expect(updates).toHaveLength(1)
    expect(updates[0].payload).toMatchObject({
      title: 'Edited long ago',
      description: 'with details',
      priority: 'high',
      status: 'in_progress',
      estimated_pomodoros: 3,
      completed_pomodoros: 1,
    })
    expect(readQueue(USER)).toEqual([])
  })

  it('a guest device (no owner) never queues anything', () => {
    seedDevice(null)
    useRootStore.getState().updateTask(T1, { title: 'guest edit' })
    expect(readQueue(USER)).toEqual([])
  })

  it('with cloud sync off nothing is queued', async () => {
    await sync.setCloudSyncEnabled(false)
    useRootStore.getState().updateTask(T1, { title: 'offline' })
    expect(readQueue(USER)).toEqual([])
    await sync.setCloudSyncEnabled(true)
  })

  it('a different account never receives the owner queue', async () => {
    useRootStore.getState().updateTask(T1, { title: 'A only' })
    expect(readQueue(USER)).toHaveLength(1)
    // B signs in: the dialog is not available in this test, so the sign-in aborts
    await sync.startSync(OTHER)
    expect(fake.state.writes.filter((w) => w.payload?.title === 'A only')).toEqual([])
    expect(readQueue(USER)).toHaveLength(1)
    writeQueue(USER, [])
  })

  describe('a different account signs in on a device that kept the first account data', () => {
    const SESSION = '22222222-2222-4222-8222-222222222222'
    beforeEach(() => {
      useRootStore.setState({
        sessionHistory: [
          {
            id: SESSION,
            taskId: T1,
            taskTitle: 'Write report',
            mode: 'pomodoro',
            duration: 25,
            completedAt: '2026-12-10T10:25:00.000Z',
          },
        ] as never,
      })
    })

    it('"import" uploads copies with new ids to the new account and leaves the first account alone', async () => {
      sync.setMigrationHandler(async () => 'merge')
      await sync.startSync(OTHER)

      const upserts = fake.state.writes.filter((w) => w.kind === 'upsert')
      const taskCreate = upserts.find((w) => w.table === 'tasks')
      const sessionCreate = upserts.find((w) => w.table === 'pomodoro_sessions')
      expect(taskCreate?.payload).toMatchObject({ user_id: OTHER, title: 'Write report' })
      expect(taskCreate?.payload?.id).not.toBe(T1)
      expect(sessionCreate?.payload).toMatchObject({
        user_id: OTHER,
        task_id: taskCreate?.payload?.id,
      })
      // nothing was sent for account A and no row of A was touched
      expect(fake.state.writes.filter((w) => w.filters.user_id === USER)).toEqual([])
      expect(storage.getItem('focusflow:lastUserId')).toBe(OTHER)
      sync.setMigrationHandler(null)
    })

    it('"remove" empties the device and uploads nothing', async () => {
      sync.setMigrationHandler(async () => 'cloud')
      await sync.startSync(OTHER)
      expect(useRootStore.getState().tasks).toEqual([])
      expect(fake.state.writes.filter((w) => w.kind === 'upsert')).toEqual([])
      sync.setMigrationHandler(null)
    })
  })
})
