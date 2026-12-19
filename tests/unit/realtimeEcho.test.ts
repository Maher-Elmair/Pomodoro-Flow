import { beforeEach, describe, expect, it, vi } from 'vitest'

const queue: { entity: string; entityId: string }[] = []

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }))
vi.mock('@/app/stores/useStore', () => ({ useStore: { getState: () => ({}), setState: () => {} } }))
vi.mock('@/app/lib/cloud/syncQueue', () => ({ readQueue: () => queue }))
vi.mock('@/app/lib/cloud/settingsSync', () => ({ pullSettings: async () => null }))
vi.mock('@/app/lib/cloud/quotesSync', () => ({ syncQuotesFromCloud: async () => {} }))

import {
  clearLocalEchoes,
  markLocalEcho,
  shouldIgnoreRealtimeEvent,
} from '@/app/lib/cloud/realtime'

const USER = '00000000-0000-4000-8000-000000000001'
const ID = '11111111-1111-4111-8111-111111111111'

describe('shouldIgnoreRealtimeEvent', () => {
  beforeEach(() => {
    queue.length = 0
    clearLocalEchoes()
  })

  it('ignores the INSERT echo of a row this device just wrote', () => {
    markLocalEcho('task', ID)
    expect(shouldIgnoreRealtimeEvent('task', ID, 'INSERT', USER)).toBe(true)
  })

  it('applies an INSERT for an id this device never wrote', () => {
    expect(shouldIgnoreRealtimeEvent('task', ID, 'INSERT', USER)).toBe(false)
  })

  it('applies an UPDATE from another device even right after a local write', () => {
    markLocalEcho('task', ID)
    expect(shouldIgnoreRealtimeEvent('task', ID, 'UPDATE', USER)).toBe(false)
  })

  it('ignores an UPDATE while a local change for that row is still queued', () => {
    queue.push({ entity: 'task', entityId: ID })
    expect(shouldIgnoreRealtimeEvent('task', ID, 'UPDATE', USER)).toBe(true)
  })

  it('does not let a queued change for another entity type hide the event', () => {
    queue.push({ entity: 'notification', entityId: ID })
    expect(shouldIgnoreRealtimeEvent('task', ID, 'DELETE', USER)).toBe(false)
  })
})
