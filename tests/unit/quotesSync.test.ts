import { beforeEach, describe, expect, it, vi } from 'vitest'

// ── Fake Supabase: just enough of the query builder, recording every write ─────────
type Row = Record<string, unknown>
const fake = vi.hoisted(() => {
  const state = {
    tables: {} as Record<string, Row[]>,
    errors: {} as Record<string, { message: string; code: string } | null>,
    writes: [] as {
      table: string
      kind: 'upsert' | 'delete'
      row?: Row
      filters?: Row
      opts?: Row
    }[],
    gate: null as Promise<void> | null,
  }
  const from = (table: string) => {
    const read = async () => {
      if (state.gate) await state.gate
      const error = state.errors[table] ?? null
      return { data: error ? null : (state.tables[table] ?? []), error }
    }
    const builder: Record<string, unknown> = {
      select: () => builder,
      order: () => builder,
      limit: () => builder,
      maybeSingle: async () => {
        const res = await read()
        return { data: res.data?.[0] ?? null, error: res.error }
      },
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => read().then(ok, bad),
      upsert: async (row: Row, opts: Row) => {
        state.writes.push({ table, kind: 'upsert', row, opts })
        return { error: state.errors[`write:${table}`] ?? null }
      },
      delete: () => {
        const filters: Row = {}
        const del: Record<string, unknown> = {
          eq: (k: string, v: unknown) => {
            filters[k] = v
            return del
          },
          then: (ok: (v: unknown) => unknown) => {
            state.writes.push({ table, kind: 'delete', filters })
            return Promise.resolve({ error: null }).then(ok)
          },
        }
        return del
      },
    }
    return builder
  }
  return { state, from }
})
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: fake.from } }))

const enqueueOp = vi.hoisted(() => vi.fn())
vi.mock('../../src/app/lib/cloud/sync', () => ({ enqueueOp }))

class MemoryStorage {
  private data = new Map<string, string>()
  getItem(key: string) {
    return this.data.get(key) ?? null
  }
  setItem(key: string, value: string) {
    this.data.set(key, String(value))
  }
  removeItem(key: string) {
    this.data.delete(key)
  }
  clear() {
    this.data.clear()
  }
}
const storage = new MemoryStorage()
vi.stubGlobal('window', { localStorage: storage, addEventListener: () => {} })

const { useQuotesStore, resetQuotesState } = await import('../../src/app/stores/useQuotesStore')
const quotesSync = await import('../../src/app/lib/cloud/quotesSync')
const { readQueue } = await import('../../src/app/lib/cloud/syncQueue')
const { readSyncedQuoteIds } = await import('../../src/app/lib/cloud/syncedQuoteIds')

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const Q1 = '11111111-1111-4111-8111-111111111111'
const T1 = '2026-12-01T10:00:00.000Z'
const T2 = '2026-12-02T10:00:00.000Z'

const op = (entity: string, type: string, entityId: string, payload: unknown) =>
  ({ id: 'op', entity, type, entityId, payload, clientUpdatedAt: T1, retries: 0 }) as never

const requestFlush = vi.fn()

beforeEach(() => {
  storage.clear()
  resetQuotesState()
  enqueueOp.mockClear()
  requestFlush.mockClear()
  fake.state.tables = {}
  fake.state.errors = {}
  fake.state.writes = []
  fake.state.gate = null
  quotesSync.unbindQuotesSync()
})

describe('pushing queued ops', () => {
  it('quote create/update upserts the full row (source → null), delete removes it', async () => {
    const q = { id: Q1, text: 'Hi', author: '', createdAt: T1, updatedAt: T2 }
    await quotesSync.pushQuoteOp(USER, op('quote', 'create', Q1, q))
    expect(fake.state.writes[0]).toEqual({
      table: 'custom_quotes',
      kind: 'upsert',
      row: {
        id: Q1,
        user_id: USER,
        text: 'Hi',
        author: '',
        source: null,
        created_at: T1,
        updated_at: T2,
      },
      opts: { onConflict: 'id' },
    })
    await quotesSync.pushQuoteOp(USER, op('quote', 'delete', Q1, {}))
    expect(fake.state.writes[1]).toEqual({
      table: 'custom_quotes',
      kind: 'delete',
      filters: { id: Q1, user_id: USER },
    })
  })

  it('flag ops upsert by (user, quote) and delete by quote id', async () => {
    await quotesSync.pushQuoteFlagOp(
      USER,
      op('quoteFlag', 'update', 'q001', {
        quoteId: 'q001',
        isFavorite: true,
        isHidden: false,
        updatedAt: T2,
      }),
    )
    expect(fake.state.writes[0]).toMatchObject({
      table: 'quote_flags',
      row: { user_id: USER, quote_id: 'q001', is_favorite: true, is_hidden: false, updated_at: T2 },
      opts: { onConflict: 'user_id,quote_id' },
    })
    await quotesSync.pushQuoteFlagOp(USER, op('quoteFlag', 'delete', 'q001', {}))
    expect(fake.state.writes[1]).toMatchObject({
      kind: 'delete',
      filters: { user_id: USER, quote_id: 'q001' },
    })
  })

  it('settings op stores the direction as one value', async () => {
    await quotesSync.pushQuoteSettingsOp(
      USER,
      op('quoteSettings', 'update', 'self', {
        settings: {
          pinnedId: 'q002',
          onlyCustom: true,
          autoDirection: false,
          rtl: true,
          showSourceOnCard: true,
          favoritesOnly: true,
          currentId: 'q005',
          currentDay: '2026-12-16',
        },
        updatedAt: T2,
      }),
    )
    expect(fake.state.writes[0]).toMatchObject({
      table: 'quote_settings',
      row: {
        user_id: USER,
        pinned_id: 'q002',
        only_custom: true,
        text_direction: 'rtl',
        show_source_on_card: true,
        favorites_only: true,
        current_id: 'q005',
        current_day: '2026-12-16',
        updated_at: T2,
      },
      opts: { onConflict: 'user_id' },
    })
  })

  it('a database error is thrown so the queue keeps the op', async () => {
    fake.state.errors['write:custom_quotes'] = { message: 'boom', code: '23514' }
    const q = { id: Q1, text: 'Hi', author: '', createdAt: T1, updatedAt: T2 }
    await expect(quotesSync.pushQuoteOp(USER, op('quote', 'create', Q1, q))).rejects.toMatchObject({
      code: '23514',
    })
  })
})

describe('pulling and merging', () => {
  it('loads the account data into an empty device and records what the server has', async () => {
    fake.state.tables = {
      custom_quotes: [
        {
          id: Q1,
          user_id: USER,
          text: 'From cloud',
          author: null,
          source: 'Book',
          created_at: T1,
          updated_at: T1,
        },
      ],
      quote_flags: [
        { user_id: USER, quote_id: 'q001', is_favorite: true, is_hidden: false, updated_at: T2 },
        { user_id: USER, quote_id: Q1, is_favorite: false, is_hidden: true, updated_at: T2 },
      ],
      quote_settings: [
        {
          user_id: USER,
          pinned_id: Q1,
          only_custom: true,
          text_direction: 'rtl',
          show_source_on_card: true,
          favorites_only: true,
          current_id: 'q007',
          current_day: '2026-12-16',
          updated_at: T2,
        },
      ],
    }
    quotesSync.bindQuotesSync(USER, requestFlush)
    await quotesSync.syncQuotesFromCloud(USER)

    const s = useQuotesStore.getState()
    expect(s.customQuotes).toEqual([
      { id: Q1, text: 'From cloud', author: '', source: 'Book', createdAt: T1, updatedAt: T1 },
    ])
    expect(s.favoriteIds).toEqual(['q001'])
    expect(s.hiddenIds).toEqual([Q1])
    expect(s.settings).toEqual({
      pinnedId: Q1,
      onlyCustom: true,
      autoDirection: false,
      rtl: true,
      showSourceOnCard: true,
      favoritesOnly: true,
      currentId: 'q007',
      currentDay: '2026-12-16',
    })
    expect(s.settingsUpdatedAt).toBe(T2)
    expect([...readSyncedQuoteIds(USER)]).toEqual([Q1])
    expect(readQueue(USER)).toEqual([]) // nothing to upload
    expect(requestFlush).not.toHaveBeenCalled()
  })

  it('uploads what only exists on this device (first sign-in with existing quotes)', async () => {
    const res = useQuotesStore.getState().addCustomQuote({ text: 'Written as a guest' })
    useQuotesStore.getState().toggleFavorite('q002')
    useQuotesStore.getState().updateSettings({ onlyCustom: true })
    if (!res.ok) throw new Error('add failed')

    quotesSync.bindQuotesSync(USER, requestFlush)
    await quotesSync.syncQuotesFromCloud(USER)

    const queue = readQueue(USER)
    expect(queue.map((o) => `${o.entity}:${o.type}:${o.entityId}`).sort()).toEqual(
      [`quote:create:${res.quote.id}`, 'quoteFlag:update:q002', 'quoteSettings:update:self'].sort(),
    )
    expect(requestFlush).toHaveBeenCalledTimes(1)
    // local data is untouched
    expect(useQuotesStore.getState().customQuotes).toHaveLength(1)
    expect(useQuotesStore.getState().favoriteIds).toEqual(['q002'])
  })

  it('removes a quote another device deleted, and un-pins it', async () => {
    quotesSync.bindQuotesSync(USER, requestFlush)
    // first pull: the server has the quote and the pin
    fake.state.tables = {
      custom_quotes: [
        {
          id: Q1,
          user_id: USER,
          text: 'Shared',
          author: '',
          source: null,
          created_at: T1,
          updated_at: T1,
        },
      ],
      quote_settings: [
        {
          user_id: USER,
          pinned_id: Q1,
          only_custom: false,
          text_direction: 'auto',
          show_source_on_card: false,
          updated_at: T1,
        },
      ],
    }
    await quotesSync.syncQuotesFromCloud(USER)
    expect(useQuotesStore.getState().customQuotes).toHaveLength(1)

    // the other device deletes it (the database also clears the pin and bumps the settings)
    fake.state.tables = {
      quote_settings: [
        {
          user_id: USER,
          pinned_id: null,
          only_custom: false,
          text_direction: 'auto',
          show_source_on_card: false,
          updated_at: T2,
        },
      ],
    }
    await quotesSync.syncQuotesFromCloud(USER)
    expect(useQuotesStore.getState().customQuotes).toEqual([])
    expect(useQuotesStore.getState().settings.pinnedId).toBeNull()
    expect(readQueue(USER)).toEqual([])
  })

  it('does not overwrite a local change that is still queued', async () => {
    fake.state.tables = {
      quote_settings: [
        {
          user_id: USER,
          pinned_id: null,
          only_custom: false,
          text_direction: 'auto',
          show_source_on_card: false,
          updated_at: '2030-01-01T00:00:00.000Z',
        },
      ],
    }
    quotesSync.bindQuotesSync(USER, requestFlush)
    useQuotesStore.getState().updateSettings({ showSourceOnCard: true })
    // enqueueOp is mocked, so put the pending op in the real queue by hand
    const { enqueue } = await import('../../src/app/lib/cloud/syncQueue')
    enqueue(USER, {
      entity: 'quoteSettings',
      type: 'update',
      entityId: 'self',
      payload: {},
      clientUpdatedAt: T1,
    })
    await quotesSync.syncQuotesFromCloud(USER)
    expect(useQuotesStore.getState().settings.showSourceOnCard).toBe(true)
  })

  it('does nothing when not bound to this user', async () => {
    fake.state.tables = {
      custom_quotes: [
        {
          id: Q1,
          user_id: USER,
          text: 'x',
          author: '',
          source: null,
          created_at: T1,
          updated_at: T1,
        },
      ],
    }
    await quotesSync.syncQuotesFromCloud(USER)
    expect(useQuotesStore.getState().customQuotes).toEqual([])
  })

  it('drops the result if the account changed while the request was in flight', async () => {
    fake.state.tables = {
      custom_quotes: [
        {
          id: Q1,
          user_id: USER,
          text: 'x',
          author: '',
          source: null,
          created_at: T1,
          updated_at: T1,
        },
      ],
    }
    let release!: () => void
    fake.state.gate = new Promise<void>((r) => (release = r))
    quotesSync.bindQuotesSync(USER, requestFlush)
    const pending = quotesSync.syncQuotesFromCloud(USER)
    quotesSync.unbindQuotesSync() // signed out meanwhile
    release()
    await pending
    expect(useQuotesStore.getState().customQuotes).toEqual([])
  })

  it('a missing table only logs a hint (once) and never throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    fake.state.errors.custom_quotes = {
      message: "Could not find the table 'public.custom_quotes'",
      code: 'PGRST205',
    }
    quotesSync.bindQuotesSync(USER, requestFlush)
    await expect(quotesSync.syncQuotesFromCloud(USER)).resolves.toBeUndefined()
    await quotesSync.syncQuotesFromCloud(USER)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toContain('20261216000000_quotes_sync.sql')
    warn.mockRestore()
  })
})
