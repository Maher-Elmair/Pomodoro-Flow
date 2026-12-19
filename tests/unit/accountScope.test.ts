import { beforeEach, describe, expect, it, vi } from 'vitest'

const resetLocalState = vi.hoisted(() => vi.fn())

type MockRoot = {
  tasks: Array<Record<string, unknown>>
  sessionHistory: Array<Record<string, unknown>>
  dailyHistory: unknown[]
  totalSessions: number
  activeTaskId: string | null
  pendingTaskSwitch: string | null
  currentCycleId: string | null
  notifications: unknown[]
}

let mockStoreState: MockRoot = emptyRoot()
let mockQuotes = emptyQuotes()

function emptyRoot(): MockRoot {
  return {
    tasks: [],
    sessionHistory: [],
    dailyHistory: [],
    totalSessions: 0,
    activeTaskId: null,
    pendingTaskSwitch: null,
    currentCycleId: null,
    notifications: [],
  }
}

function emptyQuotes() {
  return {
    favoriteIds: [] as string[],
    hiddenIds: [] as string[],
    customQuotes: [] as Array<Record<string, unknown>>,
    settings: { pinnedId: null as string | null, currentId: null as string | null },
    flagsUpdatedAt: {} as Record<string, string>,
    settingsUpdatedAt: null as string | null,
  }
}

vi.mock('../../src/app/stores/rootStore', () => ({
  resetLocalState,
  useRootStore: {
    getState: () => mockStoreState,
    setState: (patch: Partial<MockRoot>) => {
      mockStoreState = { ...mockStoreState, ...patch }
    },
  },
}))

vi.mock('../../src/app/stores/useQuotesStore', () => ({
  selectQuotesData: (s: unknown) => s,
  useQuotesStore: {
    getState: () => mockQuotes,
    setState: (patch: Partial<ReturnType<typeof emptyQuotes>>) => {
      mockQuotes = { ...mockQuotes, ...patch }
    },
  },
}))

import { readQueue, enqueue } from '../../src/app/lib/cloud/syncQueue'
import {
  handleSignedOut,
  prepareLocalScopeForUser,
  setMigrationHandler,
  setPendingSignOutChoice,
  type MigrationPreview,
} from '../../src/app/lib/cloud/accountScope'

class MemoryStorage {
  private data = new Map<string, string>()

  getItem(key: string): string | null {
    return this.data.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.data.set(key, String(value))
  }

  removeItem(key: string): void {
    this.data.delete(key)
  }
}

const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const LAST_USER_KEY = 'focusflow:lastUserId'

describe('prepareLocalScopeForUser — migration handler (MigrationDialog)', () => {
  beforeEach(() => {
    resetLocalState.mockClear()
    setMigrationHandler(null)
    mockStoreState = { ...emptyRoot(), tasks: [{ id: 't1' }] }
    mockQuotes = emptyQuotes()
    vi.stubGlobal('window', { localStorage: new MemoryStorage() })
    window.localStorage.removeItem(LAST_USER_KEY)
  })

  it('resets silently when another account owned the device but it holds nothing the user wrote', async () => {
    mockStoreState.tasks = []
    window.localStorage.setItem(LAST_USER_KEY, USER_A)

    const result = await prepareLocalScopeForUser(USER_B)

    expect(result).toBe('proceed')
    expect(resetLocalState).toHaveBeenCalledTimes(1)
  })

  it('proceeds without calling the handler when the device is empty', async () => {
    mockStoreState.tasks = []
    const handler = vi.fn()
    setMigrationHandler(handler)

    const result = await prepareLocalScopeForUser(USER_A)

    expect(result).toBe('proceed')
    expect(handler).not.toHaveBeenCalled()
    expect(resetLocalState).not.toHaveBeenCalled()
  })

  it('aborts sync when guest data exists but no handler is registered', async () => {
    const result = await prepareLocalScopeForUser(USER_A)

    expect(result).toBe('abort')
    expect(resetLocalState).not.toHaveBeenCalled()
  })

  it('invokes the handler for untagged guest data and respects merge', async () => {
    const handler = vi.fn<(preview: MigrationPreview) => Promise<'merge'>>(async () => 'merge')
    setMigrationHandler(handler)

    const result = await prepareLocalScopeForUser(USER_A)

    expect(result).toBe('proceed')
    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler.mock.calls[0][0].local?.tasks).toBe(1)
    expect(resetLocalState).not.toHaveBeenCalled()
  })

  it('resets guest rows when the user chooses cloud-only account data', async () => {
    setMigrationHandler(async () => 'cloud')

    const result = await prepareLocalScopeForUser(USER_A)

    expect(result).toBe('proceed')
    expect(resetLocalState).toHaveBeenCalledTimes(1)
  })

  it('aborts when the user cancels the import dialog', async () => {
    setMigrationHandler(async () => 'cancel')

    const result = await prepareLocalScopeForUser(USER_A)

    expect(result).toBe('abort')
    expect(resetLocalState).not.toHaveBeenCalled()
  })
})

const TASK_1 = '11111111-1111-4111-8111-111111111111'
const SESSION_1 = '22222222-2222-4222-8222-222222222222'
const QUOTE_1 = '33333333-3333-4333-8333-333333333333'

describe('prepareLocalScopeForUser — data kept from another account', () => {
  beforeEach(() => {
    resetLocalState.mockClear()
    setMigrationHandler(null)
    vi.stubGlobal('window', { localStorage: new MemoryStorage() })
    window.localStorage.setItem(LAST_USER_KEY, USER_A)
    mockStoreState = {
      ...emptyRoot(),
      tasks: [{ id: TASK_1, title: 'A task' }],
      sessionHistory: [
        {
          id: SESSION_1,
          taskId: TASK_1,
          taskTitle: 'A task',
          mode: 'pomodoro',
          duration: 25,
          completedAt: '2026-12-16T10:25:00.000Z',
        },
      ],
      activeTaskId: TASK_1,
    }
    mockQuotes = {
      ...emptyQuotes(),
      customQuotes: [{ id: QUOTE_1, text: 'q', createdAt: 'x', updatedAt: 'x' }],
      favoriteIds: [QUOTE_1],
      flagsUpdatedAt: { [QUOTE_1]: '2026-12-16T10:00:00.000Z' },
      settings: { pinnedId: QUOTE_1, currentId: QUOTE_1 },
    }
    // Two changes made after A signed out, never uploaded
    for (const id of [TASK_1, SESSION_1]) {
      enqueue(USER_A, {
        entity: 'task',
        type: 'update',
        entityId: id,
        payload: {},
        clientUpdatedAt: '2026-12-16T11:00:00.000Z',
      })
    }
  })

  it('asks instead of deleting, and reports the changes that never reached the other account', async () => {
    const handler = vi.fn<(p: MigrationPreview) => Promise<'cancel'>>(async () => 'cancel')
    setMigrationHandler(handler)

    await prepareLocalScopeForUser(USER_B)

    expect(handler).toHaveBeenCalledTimes(1)
    const preview = handler.mock.calls[0][0]
    expect(preview.source).toBe('other-account')
    expect(preview.unsentChanges).toBe(2)
    expect(preview.local?.tasks).toBe(1)
    expect(resetLocalState).not.toHaveBeenCalled()
  })

  it('aborts and keeps everything when no dialog is available', async () => {
    expect(await prepareLocalScopeForUser(USER_B)).toBe('abort')
    expect(resetLocalState).not.toHaveBeenCalled()
    expect(mockStoreState.tasks).toHaveLength(1)
  })

  it('"not now" leaves the data and the other account queue untouched', async () => {
    setMigrationHandler(async () => 'cancel')
    expect(await prepareLocalScopeForUser(USER_B)).toBe('abort')
    expect(resetLocalState).not.toHaveBeenCalled()
    expect(readQueue(USER_A)).toHaveLength(2)
  })

  it('"remove" clears this device and the other account unsent queue, nothing for B', async () => {
    setMigrationHandler(async () => 'cloud')
    expect(await prepareLocalScopeForUser(USER_B)).toBe('proceed')
    expect(resetLocalState).toHaveBeenCalledTimes(1)
    expect(readQueue(USER_A)).toEqual([])
    expect(readQueue(USER_B)).toEqual([])
  })

  it('"import" gives every row a new id and fixes every reference to it', async () => {
    setMigrationHandler(async () => 'merge')
    expect(await prepareLocalScopeForUser(USER_B)).toBe('proceed')
    expect(resetLocalState).not.toHaveBeenCalled()

    const [task] = mockStoreState.tasks
    expect(task.id).not.toBe(TASK_1)
    expect(task.title).toBe('A task')
    expect(mockStoreState.activeTaskId).toBe(task.id)
    const [session] = mockStoreState.sessionHistory
    expect(session.id).not.toBe(SESSION_1)
    expect(session.taskId).toBe(task.id)

    const [quote] = mockQuotes.customQuotes
    expect(quote.id).not.toBe(QUOTE_1)
    expect(mockQuotes.favoriteIds).toEqual([quote.id])
    expect(Object.keys(mockQuotes.flagsUpdatedAt)).toEqual([quote.id])
    expect(mockQuotes.settings).toEqual({ pinnedId: quote.id, currentId: quote.id })
  })

  it('"import" uploads the sessions under the new account and never sends the old queue', async () => {
    setMigrationHandler(async () => 'merge')
    await prepareLocalScopeForUser(USER_B)

    expect(readQueue(USER_A)).toEqual([])
    const ops = readQueue(USER_B)
    expect(ops).toHaveLength(1)
    expect(ops[0]).toMatchObject({ entity: 'session', type: 'create' })
    const payload = ops[0].payload as { id: string; task_id: string; session_type: string }
    expect(payload.id).toBe(mockStoreState.sessionHistory[0].id)
    expect(payload.task_id).toBe(mockStoreState.tasks[0].id)
    expect(payload.session_type).toBe('focus')
  })

  it('does nothing destructive when the sign-in was superseded while the dialog was open', async () => {
    setMigrationHandler(async () => 'cloud')
    expect(await prepareLocalScopeForUser(USER_B, () => false)).toBe('abort')
    expect(resetLocalState).not.toHaveBeenCalled()
    expect(readQueue(USER_A)).toHaveLength(2)
  })

  it('guest "import" queues the guest sessions for the account without changing any id', async () => {
    window.localStorage.removeItem(LAST_USER_KEY)
    setMigrationHandler(async () => 'merge')
    expect(await prepareLocalScopeForUser(USER_B)).toBe('proceed')
    expect(mockStoreState.tasks[0].id).toBe(TASK_1)
    const ops = readQueue(USER_B)
    expect(ops.map((o) => o.entityId)).toEqual([SESSION_1])
  })
})

describe('handleSignedOut — the sign-out dialog choice', () => {
  beforeEach(() => {
    resetLocalState.mockClear()
    setPendingSignOutChoice('keep')
    vi.stubGlobal('window', { localStorage: new MemoryStorage() })
    window.localStorage.setItem(LAST_USER_KEY, USER_A)
  })

  it('"remove" clears this device and the owner tag', () => {
    setPendingSignOutChoice('remove')
    handleSignedOut(USER_A, true)
    expect(resetLocalState).toHaveBeenCalledTimes(1)
    expect(window.localStorage.getItem(LAST_USER_KEY)).toBeNull()
  })

  it('"keep" leaves the data and the owner tag in place', () => {
    setPendingSignOutChoice('keep')
    handleSignedOut(USER_A, true)
    expect(resetLocalState).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(LAST_USER_KEY)).toBe(USER_A)
  })

  it('with no choice recorded (expired session, other tab) the data is kept', () => {
    handleSignedOut(USER_A, true)
    expect(resetLocalState).not.toHaveBeenCalled()
  })

  it('the choice applies to one sign-out only', () => {
    setPendingSignOutChoice('remove')
    handleSignedOut(USER_A, true)
    resetLocalState.mockClear()
    window.localStorage.setItem(LAST_USER_KEY, USER_A)
    handleSignedOut(USER_A, true)
    expect(resetLocalState).not.toHaveBeenCalled()
  })

  it('never removes device-only data (sync off), even when asked', () => {
    setPendingSignOutChoice('remove')
    handleSignedOut(USER_A, false)
    expect(resetLocalState).not.toHaveBeenCalled()
  })

  it('a kept device never lets the next, different account inherit the data unasked', async () => {
    mockStoreState = { ...emptyRoot(), tasks: [{ id: TASK_1 }] }
    handleSignedOut(USER_A, true) // keep
    expect(resetLocalState).not.toHaveBeenCalled()
    let asked: MigrationPreview | null = null
    setMigrationHandler(async (p) => {
      asked = p
      return 'cancel'
    })
    expect(await prepareLocalScopeForUser(USER_B)).toBe('abort')
    expect(asked).toMatchObject({ source: 'other-account' })
    expect(resetLocalState).not.toHaveBeenCalled()
  })
})
