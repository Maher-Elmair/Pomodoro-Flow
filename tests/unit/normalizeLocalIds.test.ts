import { beforeEach, describe, expect, it, vi } from 'vitest'

const newUuid = vi.hoisted(() => {
  let n = 0
  return () => {
    n += 1
    return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  }
})

vi.mock('../../src/app/lib/cloud/tasksSync', () => ({
  isUuid: (id: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
  newUuid,
}))

let mockNotifications: { id: string; title: string }[] = []

vi.mock('../../src/app/stores/useStore', () => ({
  useStore: {
    getState: () => ({ notifications: mockNotifications }),
    setState: (patch: { notifications?: typeof mockNotifications }) => {
      if (patch.notifications) mockNotifications = patch.notifications
    },
  },
}))

import { normalizeLocalNotificationIds } from '../../src/app/lib/cloud/normalizeLocalIds'
import { readQueue, writeQueue } from '../../src/app/lib/cloud/syncQueue'

class MemoryStorage {
  private data = new Map<string, string>()
  getItem(key: string): string | null {
    return this.data.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value)
  }
  removeItem(key: string): void {
    this.data.delete(key)
  }
}

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

beforeEach(() => {
  mockNotifications = [
    {
      id: 'notif-1784054918214',
      title: 'Session Complete',
    },
  ]
  ;(globalThis as unknown as { window: unknown }).window = {
    localStorage: new MemoryStorage(),
  }
  writeQueue(USER, [
    {
      id: 'op-1',
      entity: 'notification',
      type: 'create',
      entityId: 'notif-1784054918214',
      payload: {},
      clientUpdatedAt: '2026-07-14T18:48:38.214Z',
      retries: 0,
    },
    {
      id: 'op-2',
      entity: 'notification',
      type: 'update',
      entityId: 'notif-orphan',
      payload: { read: true },
      clientUpdatedAt: '2026-07-14T18:48:38.214Z',
      retries: 0,
    },
  ])
})

describe('normalizeLocalNotificationIds', () => {
  it('rewrites legacy notif-* ids in the store and queue', () => {
    normalizeLocalNotificationIds(USER)

    expect(mockNotifications[0].id).toMatch(/^00000000-0000-4000-8000-/)
    const queue = readQueue(USER)
    expect(queue).toHaveLength(1)
    expect(queue[0].entityId).toBe(mockNotifications[0].id)
  })
})
