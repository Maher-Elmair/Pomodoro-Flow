import { beforeEach, describe, expect, it, vi } from 'vitest'

// The store talks to the sync layer only through enqueueOp: replace it with a spy.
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
// zustand/persist reads window.localStorage when the store is created
vi.stubGlobal('window', { localStorage: storage, addEventListener: () => {} })
vi.stubGlobal('localStorage', storage)

const { useQuotesStore, resetQuotesState, MAX_CUSTOM_QUOTES } =
  await import('../../src/app/stores/useQuotesStore')

const SAVED = 'focusflow-quotes'
const opsOf = (entity: string, type?: string) =>
  enqueueOp.mock.calls.filter(([e, t]) => e === entity && (!type || t === type))

beforeEach(() => {
  resetQuotesState()
  enqueueOp.mockClear()
})

describe('custom quotes queue cloud ops', () => {
  it('add → create op with the full quote', () => {
    const res = useQuotesStore.getState().addCustomQuote({ text: ' Hello ', author: 'Me' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(enqueueOp).toHaveBeenCalledTimes(1)
    expect(enqueueOp).toHaveBeenCalledWith('quote', 'create', res.quote.id, res.quote)
    expect(res.quote.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
  })

  it('rejected adds queue nothing', () => {
    const { addCustomQuote } = useQuotesStore.getState()
    expect(addCustomQuote({ text: '   ' })).toEqual({ ok: false, reason: 'empty' })
    addCustomQuote({ text: 'once' })
    enqueueOp.mockClear()
    expect(addCustomQuote({ text: 'ONCE' })).toEqual({ ok: false, reason: 'duplicate' })
    expect(enqueueOp).not.toHaveBeenCalled()
  })

  it('enforces the 20-quote limit', () => {
    for (let i = 0; i < MAX_CUSTOM_QUOTES; i++) {
      expect(useQuotesStore.getState().addCustomQuote({ text: `quote number ${i}` }).ok).toBe(true)
    }
    enqueueOp.mockClear()
    expect(useQuotesStore.getState().addCustomQuote({ text: 'one too many' })).toEqual({
      ok: false,
      reason: 'limit',
    })
    expect(enqueueOp).not.toHaveBeenCalled()
  })

  it('edit → update op carrying the new updatedAt', async () => {
    const res = useQuotesStore.getState().addCustomQuote({ text: 'first' })
    if (!res.ok) throw new Error('add failed')
    enqueueOp.mockClear()
    await new Promise((r) => setTimeout(r, 5))
    const edited = useQuotesStore.getState().updateCustomQuote(res.quote.id, { text: 'second' })
    if (!edited.ok) throw new Error('edit failed')
    expect(edited.quote.updatedAt > res.quote.updatedAt).toBe(true)
    expect(enqueueOp).toHaveBeenCalledWith('quote', 'update', res.quote.id, edited.quote)
  })

  it('delete cleans favorite / hidden / pin, queues the deletes, and Undo queues everything back', () => {
    const s = useQuotesStore.getState()
    const res = s.addCustomQuote({ text: 'to delete' })
    if (!res.ok) throw new Error('add failed')
    const id = res.quote.id
    s.toggleFavorite(id)
    s.toggleHidden(id)
    s.updateSettings({ pinnedId: id })
    enqueueOp.mockClear()

    const removed = useQuotesStore.getState().removeCustomQuote(id)
    expect(removed).toMatchObject({ wasFavorite: true, wasHidden: true, wasPinned: true, index: 0 })
    const after = useQuotesStore.getState()
    expect(after.customQuotes).toEqual([])
    expect(after.favoriteIds).toEqual([])
    expect(after.hiddenIds).toEqual([])
    expect(after.settings.pinnedId).toBeNull()
    expect(after.flagsUpdatedAt[id]).toBeUndefined()
    expect(opsOf('quote', 'delete')).toHaveLength(1)
    expect(opsOf('quoteFlag', 'delete')).toHaveLength(1)
    expect(opsOf('quoteSettings', 'update')).toHaveLength(1) // the pin was cleared

    enqueueOp.mockClear()
    expect(useQuotesStore.getState().restoreCustomQuote(removed!)).toBe(true)
    const restored = useQuotesStore.getState()
    expect(restored.customQuotes.map((q) => q.id)).toEqual([id])
    expect(restored.favoriteIds).toEqual([id])
    expect(restored.hiddenIds).toEqual([id])
    expect(restored.settings.pinnedId).toBe(id)
    expect(opsOf('quote', 'create')).toHaveLength(1)
    expect(opsOf('quoteFlag', 'update')).toHaveLength(1)
    expect(opsOf('quoteSettings', 'update')).toHaveLength(1)
  })
})

describe('flags and settings queue cloud ops', () => {
  it('favorite / hidden toggles stamp the time and queue the full flag state', () => {
    useQuotesStore.getState().toggleFavorite('q001')
    const state = useQuotesStore.getState()
    expect(state.favoriteIds).toEqual(['q001'])
    expect(state.flagsUpdatedAt.q001).toBeTruthy()
    expect(enqueueOp).toHaveBeenLastCalledWith('quoteFlag', 'update', 'q001', {
      quoteId: 'q001',
      isFavorite: true,
      isHidden: false,
      updatedAt: state.flagsUpdatedAt.q001,
    })

    useQuotesStore.getState().toggleHidden('q001')
    expect(enqueueOp).toHaveBeenLastCalledWith(
      'quoteFlag',
      'update',
      'q001',
      expect.objectContaining({ isFavorite: true, isHidden: true }),
    )

    useQuotesStore.getState().toggleFavorite('q001')
    expect(useQuotesStore.getState().favoriteIds).toEqual([])
    expect(enqueueOp).toHaveBeenLastCalledWith(
      'quoteFlag',
      'update',
      'q001',
      expect.objectContaining({ isFavorite: false, isHidden: true }),
    )
  })

  it('settings changes queue the whole settings object once, and no-ops queue nothing', () => {
    const { updateSettings } = useQuotesStore.getState()
    updateSettings({ pinnedId: 'q002', autoDirection: false, rtl: true })
    expect(enqueueOp).toHaveBeenCalledTimes(1)
    const state = useQuotesStore.getState()
    expect(state.settingsUpdatedAt).toBeTruthy()
    expect(enqueueOp).toHaveBeenCalledWith('quoteSettings', 'update', 'self', {
      settings: state.settings,
      updatedAt: state.settingsUpdatedAt,
    })

    enqueueOp.mockClear()
    updateSettings({ pinnedId: 'q002' }) // same value
    updateSettings({})
    expect(enqueueOp).not.toHaveBeenCalled()
  })
})

describe('account switch', () => {
  it('resetQuotesState wipes everything and queues nothing', () => {
    const s = useQuotesStore.getState()
    s.addCustomQuote({ text: 'private to account A' })
    s.toggleFavorite('q001')
    s.updateSettings({ onlyCustom: true })
    enqueueOp.mockClear()

    resetQuotesState()
    const after = useQuotesStore.getState()
    expect(after.customQuotes).toEqual([])
    expect(after.favoriteIds).toEqual([])
    expect(after.settings.onlyCustom).toBe(false)
    expect(after.settingsUpdatedAt).toBeNull()
    expect(enqueueOp).not.toHaveBeenCalled()
  })
})

describe('local persistence', () => {
  it('saves a versioned, plain-JSON copy without the actions', () => {
    useQuotesStore.getState().addCustomQuote({ text: 'saved' })
    useQuotesStore.getState().toggleFavorite('q003')
    const saved = JSON.parse(storage.getItem(SAVED)!)
    expect(saved.version).toBe(2)
    expect(Object.keys(saved.state).sort()).toEqual([
      'customQuotes',
      'favoriteIds',
      'flagsUpdatedAt',
      'hiddenIds',
      'settings',
      'settingsUpdatedAt',
    ])
    expect(saved.state.customQuotes[0].text).toBe('saved')
  })

  it('loads an old version-1 save and repairs a damaged one', async () => {
    storage.setItem(
      SAVED,
      JSON.stringify({
        version: 1,
        state: {
          favoriteIds: ['q001'],
          hiddenIds: [],
          customQuotes: [
            {
              id: '11111111-1111-4111-8111-111111111111',
              text: 'old',
              author: '',
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
            { id: 'x', text: '' },
          ],
          settings: { pinnedId: null, onlyCustom: true },
        },
      }),
    )
    await useQuotesStore.persist.rehydrate()
    const s = useQuotesStore.getState()
    expect(s.customQuotes.map((q) => q.text)).toEqual(['old'])
    expect(s.favoriteIds).toEqual(['q001'])
    expect(s.settings).toMatchObject({ onlyCustom: true, autoDirection: true })
    expect(s.flagsUpdatedAt).toEqual({})
    expect(typeof s.toggleFavorite).toBe('function') // actions survive a rehydrate

    // A save that is not even valid JSON must not crash the app: start from defaults
    resetQuotesState()
    storage.setItem(SAVED, '{not json')
    await expect(useQuotesStore.persist.rehydrate()).resolves.not.toThrow()
    expect(useQuotesStore.getState().customQuotes).toEqual([])
    expect(useQuotesStore.getState().settings).toMatchObject({ pinnedId: null })
  })
})
