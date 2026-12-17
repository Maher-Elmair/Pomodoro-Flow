import { describe, it, expect, vi, beforeEach } from 'vitest'

const upserts: unknown[] = []
const updates: unknown[] = []

vi.mock('@/integrations/supabase/client', () => {
  const from = () => ({
    select: () => ({
      eq: () => ({ maybeSingle: async () => ({ data: { extra: {} }, error: null }) }),
    }),
    upsert: async (row: unknown) => {
      upserts.push(row)
      await new Promise((r) => setTimeout(r, 5))
      return { error: null }
    },
    update: (row: unknown) => ({
      eq: async () => {
        updates.push(row)
        await new Promise((r) => setTimeout(r, 5))
        return { error: null }
      },
    }),
  })
  return { supabase: { from } }
})

import { pushSettingsOp } from '@/app/lib/cloud/settingsSync'
import { DEFAULT_SETTINGS } from '@/app/domain/pomodoro/timer.types'
import type { SyncOp } from '@/app/lib/cloud/syncQueue'

const op = (payload: unknown): SyncOp =>
  ({
    id: 'x',
    entity: 'setting',
    type: 'update',
    entityId: 'self',
    payload,
    clientUpdatedAt: new Date().toISOString(),
    retries: 0,
  }) as SyncOp

const USER = '00000000-0000-4000-8000-000000000001'

describe('pushSettingsOp', () => {
  beforeEach(() => {
    upserts.length = 0
    updates.length = 0
  })

  it('pushes a settings op exactly once (no endless re-push loop)', async () => {
    await pushSettingsOp(USER, op({ settings: { ...DEFAULT_SETTINGS, theme: 'dark' } }))
    await new Promise((r) => setTimeout(r, 80))
    expect(upserts).toHaveLength(1)
    expect((upserts[0] as { theme: string }).theme).toBe('dark')
  })

  it('a timer-only broadcast never drops a pending theme change', async () => {
    const first = pushSettingsOp(USER, op({ settings: { ...DEFAULT_SETTINGS, theme: 'light' } }))
    const second = pushSettingsOp(USER, op({ settings: { ...DEFAULT_SETTINGS, theme: 'dark' } }))
    const third = pushSettingsOp(USER, op({ timerOnly: true, activeTimer: null }))
    await Promise.all([first, second, third])
    await new Promise((r) => setTimeout(r, 80))
    expect((upserts.at(-1) as { theme: string }).theme).toBe('dark')
  })
})
