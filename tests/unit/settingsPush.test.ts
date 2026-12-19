import { describe, it, expect, vi, beforeEach } from 'vitest'

type RpcCall = { fn: string; args: Record<string, unknown> }
const rpcCalls: RpcCall[] = []

const USER = '00000000-0000-4000-8000-000000000001'
const OTHER_USER = '00000000-0000-4000-8000-000000000002'

let sessionUserId: string | null = USER

vi.mock('@/integrations/supabase/client', () => {
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    rpcCalls.push({ fn, args })
    await new Promise((r) => setTimeout(r, 5))
    return { error: null }
  }
  const auth = {
    getSession: async () => ({
      data: { session: sessionUserId ? { user: { id: sessionUserId } } : null },
    }),
  }
  return { supabase: { rpc, auth } }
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

const columnsOf = (call: RpcCall) => call.args.p_columns as Record<string, unknown>

describe('pushSettingsOp', () => {
  beforeEach(() => {
    rpcCalls.length = 0
    sessionUserId = USER
  })

  it('pushes a settings op exactly once (no endless re-push loop)', async () => {
    await pushSettingsOp(USER, op({ settings: { ...DEFAULT_SETTINGS, theme: 'dark' } }))
    await new Promise((r) => setTimeout(r, 80))
    expect(rpcCalls).toHaveLength(1)
    expect(rpcCalls[0].fn).toBe('push_user_settings')
    expect(columnsOf(rpcCalls[0]).theme).toBe('dark')
  })

  it('a timer-only broadcast never drops a pending theme change', async () => {
    const first = pushSettingsOp(USER, op({ settings: { ...DEFAULT_SETTINGS, theme: 'light' } }))
    const second = pushSettingsOp(USER, op({ settings: { ...DEFAULT_SETTINGS, theme: 'dark' } }))
    const third = pushSettingsOp(USER, op({ timerOnly: true, activeTimer: null }))
    await Promise.all([first, second, third])
    await new Promise((r) => setTimeout(r, 80))
    expect(columnsOf(rpcCalls.at(-1)!).theme).toBe('dark')
  })

  it('sends only the timer for a timer-only payload so other keys are never rewritten', async () => {
    await pushSettingsOp(USER, op({ timerOnly: true, activeTimer: null }))
    expect(rpcCalls).toHaveLength(1)
    expect(rpcCalls[0].args).toEqual({ p_timer: null, p_set_timer: true })
  })

  it('does not touch the timer when the payload carries no timer snapshot', async () => {
    await pushSettingsOp(USER, op({ settings: { ...DEFAULT_SETTINGS } }))
    expect(rpcCalls[0].args.p_set_timer).toBe(false)
    expect('p_timer' in rpcCalls[0].args).toBe(false)
  })

  it('never writes device-local playback state', async () => {
    await pushSettingsOp(
      USER,
      op({ settings: { ...DEFAULT_SETTINGS, activeSounds: ['rain'] } as never }),
    )
    expect(JSON.stringify(rpcCalls[0].args)).not.toContain('activeSounds')
  })

  it('drops a queued payload that belongs to another account', async () => {
    sessionUserId = OTHER_USER
    await pushSettingsOp(USER, op({ settings: { ...DEFAULT_SETTINGS, theme: 'dark' } }))
    expect(rpcCalls).toHaveLength(0)
  })
})
