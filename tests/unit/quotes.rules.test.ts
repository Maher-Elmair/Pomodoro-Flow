import { describe, expect, it } from 'vitest'

import {
  DEFAULT_QUOTE_SETTINGS,
  EMPTY_QUOTES_DATA,
  MAX_AUTHOR_LENGTH,
  MAX_CUSTOM_QUOTES,
  MAX_QUOTE_LENGTH,
  MAX_SOURCE_LENGTH,
  applyTextDirection,
  cleanQuoteInput,
  dayKey,
  quoteOfTheDay,
  rekeyQuotesData,
  isDuplicateQuote,
  sanitizeQuotesData,
  toTextDirection,
} from '../../src/app/domain/quotes/quotes.rules'
import type { CustomQuote } from '../../src/app/domain/quotes/quotes.types'
import { quotes as builtIn } from '../../src/app/data/quotes/en'

const NOW = '2026-12-16T10:00:00.000Z'
const ID_1 = '11111111-1111-4111-8111-111111111111'
const ID_2 = '22222222-2222-4222-8222-222222222222'

function custom(id: string, text: string, extra: Partial<CustomQuote> = {}): CustomQuote {
  return { id, text, author: '', createdAt: NOW, updatedAt: NOW, ...extra }
}

describe('cleanQuoteInput', () => {
  it('trims and caps every field, and turns an empty source into undefined', () => {
    const out = cleanQuoteInput({
      text: `  ${'a'.repeat(MAX_QUOTE_LENGTH + 20)}  `,
      author: ` ${'b'.repeat(MAX_AUTHOR_LENGTH + 5)} `,
      source: '   ',
    })
    expect(out.text).toHaveLength(MAX_QUOTE_LENGTH)
    expect(out.author).toHaveLength(MAX_AUTHOR_LENGTH)
    expect(out.source).toBeUndefined()
    expect(
      cleanQuoteInput({ text: 'x', source: 's'.repeat(MAX_SOURCE_LENGTH + 9) }).source,
    ).toHaveLength(MAX_SOURCE_LENGTH)
  })
})

describe('isDuplicateQuote', () => {
  it('ignores case and spacing, and also checks the built-in quotes', () => {
    const list = [custom(ID_1, 'Keep   Going')]
    expect(isDuplicateQuote('  keep going ', list)).toBe(true)
    expect(isDuplicateQuote(builtIn[0].text.toUpperCase(), [])).toBe(true)
    expect(isDuplicateQuote('something new', list)).toBe(false)
  })

  it('does not count the quote being edited against itself', () => {
    const list = [custom(ID_1, 'Keep going')]
    expect(isDuplicateQuote('Keep going', list, ID_1)).toBe(false)
  })
})

describe('text direction mapping', () => {
  it('collapses the two booleans into one cloud value and back', () => {
    expect(toTextDirection({ autoDirection: true, rtl: true })).toBe('auto')
    expect(toTextDirection({ autoDirection: false, rtl: true })).toBe('rtl')
    expect(toTextDirection({ autoDirection: false, rtl: false })).toBe('ltr')
    expect(applyTextDirection({ autoDirection: false, rtl: false }, 'rtl')).toEqual({
      autoDirection: false,
      rtl: true,
    })
  })

  it("'auto' keeps the remembered manual choice", () => {
    expect(applyTextDirection({ autoDirection: false, rtl: true }, 'auto')).toEqual({
      autoDirection: true,
      rtl: true,
    })
  })
})

describe('sanitizeQuotesData', () => {
  it('returns defaults for anything that is not an object', () => {
    for (const bad of [undefined, null, 'x', 42, [], true]) {
      const out = sanitizeQuotesData(bad, NOW)
      expect(out.customQuotes).toEqual([])
      expect(out.favoriteIds).toEqual([])
      expect(out.settings).toEqual(DEFAULT_QUOTE_SETTINGS)
      expect(out.settingsUpdatedAt).toBeNull()
    }
  })

  it('completes a version-1 save (no timestamps) without losing anything', () => {
    const v1 = {
      favoriteIds: ['q001', ID_1],
      hiddenIds: ['q002'],
      customQuotes: [{ id: ID_1, text: 'Mine', author: 'Me', createdAt: NOW, updatedAt: NOW }],
      settings: { ...DEFAULT_QUOTE_SETTINGS, pinnedId: ID_1, rtl: true },
    }
    const out = sanitizeQuotesData(v1, NOW)
    expect(out.favoriteIds).toEqual(['q001', ID_1])
    expect(out.hiddenIds).toEqual(['q002'])
    expect(out.customQuotes).toHaveLength(1)
    expect(out.settings.pinnedId).toBe(ID_1)
    expect(out.settings.rtl).toBe(true)
    expect(out.flagsUpdatedAt).toEqual({})
    expect(out.settingsUpdatedAt).toBeNull()
  })

  it('drops invalid, empty, duplicate and built-in-id quotes; repairs bad dates', () => {
    const out = sanitizeQuotesData(
      {
        customQuotes: [
          null,
          { id: ID_1, text: '   ' },
          { id: ID_1, text: 'Good', createdAt: 'not a date' },
          { id: ID_2, text: 'good' }, // same text again
          { id: 'q001', text: 'Pretends to be built-in' },
          { id: 5, text: 'bad id type' },
        ],
      },
      NOW,
    )
    expect(out.customQuotes).toHaveLength(1)
    expect(out.customQuotes[0]).toMatchObject({
      id: ID_1,
      text: 'Good',
      createdAt: NOW,
      updatedAt: NOW,
    })
  })

  it('caps the list at the custom quote limit', () => {
    const many = Array.from({ length: MAX_CUSTOM_QUOTES + 5 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      text: `quote ${i}`,
    }))
    expect(sanitizeQuotesData({ customQuotes: many }, NOW).customQuotes).toHaveLength(
      MAX_CUSTOM_QUOTES,
    )
  })

  it('gives a non-uuid id a real uuid and updates every reference to it', () => {
    const out = sanitizeQuotesData(
      {
        customQuotes: [{ id: 'q-old-id', text: 'Legacy' }],
        favoriteIds: ['q-old-id', 'q-old-id', 'q003'],
        hiddenIds: ['q-old-id'],
        settings: { pinnedId: 'q-old-id' },
        flagsUpdatedAt: { 'q-old-id': NOW },
      },
      NOW,
    )
    const id = out.customQuotes[0].id
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(out.favoriteIds).toEqual([id, 'q003'])
    expect(out.hiddenIds).toEqual([id])
    expect(out.settings.pinnedId).toBe(id)
    expect(out.flagsUpdatedAt).toEqual({ [id]: NOW })
  })

  it('is idempotent: cleaning clean data changes nothing', () => {
    const once = sanitizeQuotesData(
      {
        favoriteIds: ['q001'],
        customQuotes: [custom(ID_1, 'Mine')],
        settings: { ...DEFAULT_QUOTE_SETTINGS, onlyCustom: true },
        flagsUpdatedAt: { q001: NOW },
        settingsUpdatedAt: NOW,
      },
      NOW,
    )
    expect(sanitizeQuotesData(once, NOW)).toEqual(once)
  })

  it('ignores wrong-typed settings and keeps the defaults for them', () => {
    const out = sanitizeQuotesData({ settings: { onlyCustom: 'yes', pinnedId: 7, rtl: 1 } }, NOW)
    expect(out.settings).toEqual(DEFAULT_QUOTE_SETTINGS)
  })
})

describe('which quote the card shows', () => {
  it('dayKey is the local calendar day, zero padded', () => {
    expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
    expect(dayKey(new Date(2026, 11, 16, 0, 1))).toBe('2026-12-16')
  })

  it('quote of the day is the same for the whole day and moves on the next day', () => {
    const pool = ['a', 'b', 'c', 'd', 'e']
    const morning = quoteOfTheDay(pool, new Date(2026, 5, 10, 6, 0))
    const night = quoteOfTheDay(pool, new Date(2026, 5, 10, 23, 30))
    const tomorrow = quoteOfTheDay(pool, new Date(2026, 5, 11, 6, 0))
    expect(morning).toBe(night)
    expect(tomorrow).not.toBe(morning)
    expect(quoteOfTheDay([], new Date())).toBeUndefined()
  })

  it('sanitizes the synced selection fields', () => {
    const ok = sanitizeQuotesData(
      { settings: { favoritesOnly: true, currentId: 'q009', currentDay: '2026-12-16' } },
      NOW,
    )
    expect(ok.settings).toMatchObject({
      favoritesOnly: true,
      currentId: 'q009',
      currentDay: '2026-12-16',
    })
    const bad = sanitizeQuotesData(
      { settings: { favoritesOnly: 'yes', currentId: '', currentDay: 'yesterday' } },
      NOW,
    )
    expect(bad.settings).toMatchObject({ favoritesOnly: false, currentId: null, currentDay: null })
  })
})

describe('rekeyQuotesData', () => {
  const Q1 = '11111111-1111-4111-8111-111111111111'
  const Q2 = '22222222-2222-4222-8222-222222222222'
  const data = {
    ...EMPTY_QUOTES_DATA,
    customQuotes: [
      { id: Q1, text: 'one', author: '', source: '', createdAt: 'a', updatedAt: 'a' },
      { id: Q2, text: 'two', author: '', source: '', createdAt: 'b', updatedAt: 'b' },
    ],
    favoriteIds: [Q1, 'builtin-1'],
    hiddenIds: [Q2],
    flagsUpdatedAt: { [Q1]: 't1', [Q2]: 't2', 'builtin-1': 't3' },
    settings: { ...EMPTY_QUOTES_DATA.settings, pinnedId: Q1, currentId: Q2 },
  }

  it('gives every custom quote a new id and moves its flags, pin and current quote along', () => {
    let n = 0
    const out = rekeyQuotesData(data, () => `new-${++n}`)
    expect(out.customQuotes.map((q) => q.id)).toEqual(['new-1', 'new-2'])
    expect(out.customQuotes.map((q) => q.text)).toEqual(['one', 'two'])
    expect(out.favoriteIds).toEqual(['new-1', 'builtin-1'])
    expect(out.hiddenIds).toEqual(['new-2'])
    expect(out.flagsUpdatedAt).toEqual({ 'new-1': 't1', 'new-2': 't2', 'builtin-1': 't3' })
    expect(out.settings.pinnedId).toBe('new-1')
    expect(out.settings.currentId).toBe('new-2')
  })

  it('leaves the original untouched and keeps null pins null', () => {
    const out = rekeyQuotesData(EMPTY_QUOTES_DATA, () => 'x')
    expect(out.settings.pinnedId).toBeNull()
    expect(data.customQuotes[0].id).toBe(Q1)
  })
})
