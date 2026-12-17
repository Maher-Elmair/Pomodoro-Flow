import { describe, expect, it } from 'vitest'

import {
  mergePulledQuotes,
  type PendingQuoteOps,
  type RemoteQuotes,
} from '../../src/app/lib/cloud/quotesMerge.rules'
import { DEFAULT_QUOTE_SETTINGS, EMPTY_QUOTES_DATA } from '../../src/app/domain/quotes/quotes.rules'
import type { CustomQuote, QuotesData } from '../../src/app/domain/quotes/quotes.types'

const T1 = '2026-12-01T10:00:00.000Z'
const T2 = '2026-12-02T10:00:00.000Z'
const T3 = '2026-12-03T10:00:00.000Z'
const NOW = '2026-12-16T10:00:00.000Z'
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const C = '33333333-3333-4333-8333-333333333333'
const BUILT_IN = new Set(['q001', 'q002', 'q003'])

const quote = (id: string, text: string, at = T1, createdAt = T1): CustomQuote => ({
  id,
  text,
  author: '',
  createdAt,
  updatedAt: at,
})
const local = (patch: Partial<QuotesData> = {}): QuotesData => ({ ...EMPTY_QUOTES_DATA, ...patch })
const remote = (patch: Partial<RemoteQuotes> = {}): RemoteQuotes => ({
  customQuotes: [],
  flags: [],
  settings: null,
  ...patch,
})
const NOTHING_PENDING: PendingQuoteOps = { quotes: new Set(), flags: new Set(), settings: false }

function merge(
  l: QuotesData,
  r: RemoteQuotes,
  opts: { synced?: string[]; pending?: Partial<PendingQuoteOps> } = {},
) {
  return mergePulledQuotes({
    remote: r,
    local: l,
    syncedQuoteIds: new Set(opts.synced ?? []),
    pending: { ...NOTHING_PENDING, ...opts.pending },
    builtInIds: BUILT_IN,
    now: NOW,
  })
}

describe('custom quotes', () => {
  it('adds quotes created on another device', () => {
    const plan = merge(local(), remote({ customQuotes: [quote(A, 'remote one')] }))
    expect(plan.data.customQuotes.map((q) => q.id)).toEqual([A])
    expect(plan.quotesToPush).toEqual([])
  })

  it('keeps and uploads a local quote the server has never seen', () => {
    const q = quote(A, 'offline one')
    const plan = merge(local({ customQuotes: [q] }), remote())
    expect(plan.data.customQuotes).toEqual([q])
    expect(plan.quotesToPush).toEqual([q])
  })

  it('drops a local quote that was synced before but is gone from the server', () => {
    const plan = merge(local({ customQuotes: [quote(A, 'x')] }), remote(), { synced: [A] })
    expect(plan.data.customQuotes).toEqual([])
    expect(plan.remoteDeletedIds).toEqual([A])
    expect(plan.quotesToPush).toEqual([])
  })

  it('does not drop a synced quote while its local change is still queued', () => {
    const q = quote(A, 'edited offline', T3)
    const plan = merge(local({ customQuotes: [q] }), remote(), {
      synced: [A],
      pending: { quotes: new Set([A]) },
    })
    expect(plan.data.customQuotes).toEqual([q])
    expect(plan.remoteDeletedIds).toEqual([])
  })

  it('last write wins: the newer side is kept, and a newer local copy is re-pushed', () => {
    const newerRemote = merge(
      local({ customQuotes: [quote(A, 'old text', T1)] }),
      remote({ customQuotes: [quote(A, 'new text', T2)] }),
      { synced: [A] },
    )
    expect(newerRemote.data.customQuotes[0].text).toBe('new text')
    expect(newerRemote.quotesToPush).toEqual([])

    const newerLocal = merge(
      local({ customQuotes: [quote(A, 'local text', T3)] }),
      remote({ customQuotes: [quote(A, 'server text', T2)] }),
      { synced: [A] },
    )
    expect(newerLocal.data.customQuotes[0].text).toBe('local text')
    expect(newerLocal.quotesToPush).toHaveLength(1)
  })

  it('a queued local edit always beats the server copy', () => {
    const plan = merge(
      local({ customQuotes: [quote(A, 'mine', T1)] }),
      remote({ customQuotes: [quote(A, 'theirs', T3)] }),
      { synced: [A], pending: { quotes: new Set([A]) } },
    )
    expect(plan.data.customQuotes[0].text).toBe('mine')
  })

  it('a queued local delete keeps the quote gone even though the server still has it', () => {
    const plan = merge(local(), remote({ customQuotes: [quote(A, 'x')] }), {
      synced: [A],
      pending: { quotes: new Set([A]) },
    })
    expect(plan.data.customQuotes).toEqual([])
  })

  it('orders by creation time and never keeps more than 20', () => {
    const many = Array.from({ length: 22 }, (_, i) =>
      quote(
        `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        `q${i}`,
        T1,
        `2026-11-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
      ),
    )
    const plan = merge(
      local({ customQuotes: many.slice(10) }),
      remote({ customQuotes: many.slice(0, 10) }),
    )
    expect(plan.data.customQuotes).toHaveLength(20)
    expect(plan.data.customQuotes.map((q) => q.text)).toEqual(many.slice(0, 20).map((q) => q.text))
    // the two that did not fit are not pushed
    expect(plan.quotesToPush.every((q) => plan.data.customQuotes.some((k) => k.id === q.id))).toBe(
      true,
    )
  })
})

describe('favorite / hidden flags', () => {
  it('takes the cloud flags on a fresh device', () => {
    const plan = merge(
      local(),
      remote({ flags: [{ quoteId: 'q001', isFavorite: true, isHidden: false, updatedAt: T2 }] }),
    )
    expect(plan.data.favoriteIds).toEqual(['q001'])
    expect(plan.data.flagsUpdatedAt).toEqual({ q001: T2 })
    expect(plan.flagsToPush).toEqual([])
  })

  it('uploads flags that exist only locally (data from before sync)', () => {
    const plan = merge(local({ favoriteIds: ['q002'], hiddenIds: ['q003'] }), remote())
    expect(plan.data.favoriteIds).toEqual(['q002'])
    expect(plan.data.hiddenIds).toEqual(['q003'])
    expect(plan.flagsToPush.sort()).toEqual(['q002', 'q003'])
    expect(plan.data.flagsUpdatedAt.q002).toBe(NOW) // no timestamp existed → "now"
  })

  it('resolves each quote on its own, so two devices flagging different quotes both win', () => {
    const plan = merge(
      local({ favoriteIds: ['q001'], flagsUpdatedAt: { q001: T3 } }),
      remote({ flags: [{ quoteId: 'q002', isFavorite: true, isHidden: false, updatedAt: T2 }] }),
    )
    expect(plan.data.favoriteIds.sort()).toEqual(['q001', 'q002'])
    expect(plan.flagsToPush).toEqual(['q001'])
  })

  it('newer side wins for the same quote', () => {
    const remoteNewer = merge(
      local({ favoriteIds: ['q001'], flagsUpdatedAt: { q001: T1 } }),
      remote({ flags: [{ quoteId: 'q001', isFavorite: false, isHidden: false, updatedAt: T2 }] }),
    )
    expect(remoteNewer.data.favoriteIds).toEqual([]) // un-favorited elsewhere
    const localNewer = merge(
      local({ favoriteIds: [], flagsUpdatedAt: { q001: T3 } }),
      remote({ flags: [{ quoteId: 'q001', isFavorite: true, isHidden: false, updatedAt: T2 }] }),
    )
    expect(localNewer.data.favoriteIds).toEqual([])
    expect(localNewer.flagsToPush).toEqual(['q001'])
  })

  it('keeps a queued local flag change', () => {
    const plan = merge(
      local({ hiddenIds: ['q001'], flagsUpdatedAt: { q001: T1 } }),
      remote({ flags: [{ quoteId: 'q001', isFavorite: false, isHidden: false, updatedAt: T3 }] }),
      { pending: { flags: new Set(['q001']) } },
    )
    expect(plan.data.hiddenIds).toEqual(['q001'])
    expect(plan.flagsToPush).toEqual([]) // already queued
  })

  it('drops flags of quotes that no longer exist', () => {
    const plan = merge(
      local({ favoriteIds: [A], flagsUpdatedAt: { [A]: T1 } }),
      remote({ flags: [{ quoteId: B, isFavorite: true, isHidden: false, updatedAt: T2 }] }),
    )
    expect(plan.data.favoriteIds).toEqual([])
    expect(plan.data.flagsUpdatedAt).toEqual({})
  })

  it('keeps this device order and appends new cloud favorites', () => {
    const plan = merge(
      local({ favoriteIds: ['q003', 'q001'], flagsUpdatedAt: { q003: T2, q001: T2 } }),
      remote({
        flags: [
          { quoteId: 'q003', isFavorite: true, isHidden: false, updatedAt: T2 },
          { quoteId: 'q001', isFavorite: true, isHidden: false, updatedAt: T2 },
          { quoteId: 'q002', isFavorite: true, isHidden: false, updatedAt: T2 },
        ],
      }),
    )
    expect(plan.data.favoriteIds).toEqual(['q003', 'q001', 'q002'])
  })
})

describe('settings', () => {
  const cloud = {
    settings: { ...DEFAULT_QUOTE_SETTINGS, pinnedId: 'q002', onlyCustom: true },
    updatedAt: T2,
  }

  it('adopts the cloud settings on a device that never changed them', () => {
    const plan = merge(local(), remote({ settings: cloud }))
    expect(plan.data.settings).toEqual(cloud.settings)
    expect(plan.data.settingsUpdatedAt).toBe(T2)
    expect(plan.pushSettings).toBe(false)
  })

  it('uploads local settings when the cloud has none, but only if the user changed them', () => {
    expect(merge(local(), remote()).pushSettings).toBe(false)
    const changed = merge(
      local({ settings: { ...DEFAULT_QUOTE_SETTINGS, rtl: true }, settingsUpdatedAt: T1 }),
      remote(),
    )
    expect(changed.pushSettings).toBe(true)
    expect(changed.data.settings.rtl).toBe(true)
  })

  it('last write wins, and a newer local copy is pushed', () => {
    const newerLocal = merge(
      local({
        settings: { ...DEFAULT_QUOTE_SETTINGS, showSourceOnCard: true },
        settingsUpdatedAt: T3,
      }),
      remote({ settings: cloud }),
    )
    expect(newerLocal.data.settings.showSourceOnCard).toBe(true)
    expect(newerLocal.pushSettings).toBe(true)
  })

  it('a queued local settings change is never overwritten', () => {
    const plan = merge(
      local({ settings: { ...DEFAULT_QUOTE_SETTINGS, rtl: true }, settingsUpdatedAt: T1 }),
      remote({ settings: cloud }),
      { pending: { settings: true } },
    )
    expect(plan.data.settings.rtl).toBe(true)
    expect(plan.pushSettings).toBe(false)
  })

  it('clears a pin whose quote was deleted on another device', () => {
    const plan = merge(
      local(),
      remote({ settings: { settings: { ...DEFAULT_QUOTE_SETTINGS, pinnedId: C }, updatedAt: T2 } }),
    )
    expect(plan.data.settings.pinnedId).toBeNull()
  })

  it('keeps a pin on a built-in quote and on a custom quote that exists', () => {
    const builtInPin = merge(
      local(),
      remote({
        settings: { settings: { ...DEFAULT_QUOTE_SETTINGS, pinnedId: 'q001' }, updatedAt: T2 },
      }),
    )
    expect(builtInPin.data.settings.pinnedId).toBe('q001')
    const customPin = merge(
      local(),
      remote({
        customQuotes: [quote(A, 'mine')],
        settings: { settings: { ...DEFAULT_QUOTE_SETTINGS, pinnedId: A }, updatedAt: T2 },
      }),
    )
    expect(customPin.data.settings.pinnedId).toBe(A)
  })
})
