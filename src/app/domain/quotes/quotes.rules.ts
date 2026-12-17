// ─────────────────────────────────────────────────────────────────────────────
// Quote rules (pure).
//
// Everything that decides what a valid custom quote / saved quotes state is lives
// here, free of React, zustand and Supabase, so the store, the cloud sync and the
// tests all follow exactly the same rules.
// ─────────────────────────────────────────────────────────────────────────────

import { quotes as builtInQuotes } from '@/app/data/quotes/en'
import { isUuid, newUuid } from '@/app/lib/uuid'
import type {
  CustomQuote,
  NewCustomQuote,
  QuoteSettings,
  QuotesData,
  QuoteTextDirection,
} from './quotes.types'

// The database CHECK constraints (supabase/migrations/*_quotes_sync.sql) use the same numbers.
export const MAX_CUSTOM_QUOTES = 20
export const MAX_QUOTE_LENGTH = 280
export const MAX_AUTHOR_LENGTH = 60
export const MAX_SOURCE_LENGTH = 80

// Favorites / hidden are lists of ids; this only guards against a corrupted save.
const MAX_FLAGGED_IDS = 500

export const DEFAULT_QUOTE_SETTINGS: QuoteSettings = {
  pinnedId: null,
  onlyCustom: false,
  autoDirection: true,
  rtl: false,
  showSourceOnCard: false,
  favoritesOnly: false,
  currentId: null,
  currentDay: null,
}

export const EMPTY_QUOTES_DATA: QuotesData = {
  favoriteIds: [],
  hiddenIds: [],
  customQuotes: [],
  settings: DEFAULT_QUOTE_SETTINGS,
  flagsUpdatedAt: {},
  settingsUpdatedAt: null,
}

export const BUILT_IN_QUOTE_IDS: ReadonlySet<string> = new Set(builtInQuotes.map((q) => q.id))

// Same quote typed with different spacing or letter case counts as a duplicate
export const normalizeQuoteText = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()

export const cleanQuoteInput = (input: NewCustomQuote) => ({
  text: input.text.trim().slice(0, MAX_QUOTE_LENGTH),
  author: (input.author ?? '').trim().slice(0, MAX_AUTHOR_LENGTH),
  source: (input.source ?? '').trim().slice(0, MAX_SOURCE_LENGTH) || undefined,
})

export function isDuplicateQuote(text: string, custom: CustomQuote[], ignoreId?: string) {
  const key = normalizeQuoteText(text)
  return (
    builtInQuotes.some((q) => normalizeQuoteText(q.text) === key) ||
    custom.some((q) => q.id !== ignoreId && normalizeQuoteText(q.text) === key)
  )
}

// ── Which quote the card shows ─────────────────────────────────────────────────────

/** Local calendar day as YYYY-MM-DD. */
export function dayKey(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Same quote for the whole day on every device (the pool is in a shared order). */
export function quoteOfTheDay<T>(pool: T[], date: Date = new Date()): T | undefined {
  if (pool.length === 0) return undefined
  const startOfYear = new Date(date.getFullYear(), 0, 0)
  const dayOfYear = Math.floor((date.getTime() - startOfYear.getTime()) / 86_400_000)
  return pool[dayOfYear % pool.length]
}

// ── Text direction (cloud stores one value, the store keeps two booleans) ──────────

export function toTextDirection(
  s: Pick<QuoteSettings, 'autoDirection' | 'rtl'>,
): QuoteTextDirection {
  if (s.autoDirection) return 'auto'
  return s.rtl ? 'rtl' : 'ltr'
}

export function applyTextDirection(
  s: Pick<QuoteSettings, 'autoDirection' | 'rtl'>,
  dir: QuoteTextDirection,
): Pick<QuoteSettings, 'autoDirection' | 'rtl'> {
  // 'auto' keeps the remembered manual choice, so switching back later restores it
  if (dir === 'auto') return { autoDirection: true, rtl: s.rtl }
  return { autoDirection: false, rtl: dir === 'rtl' }
}

// ── Sanitizing what comes out of localStorage ───────────────────────────────────────
// A save can be old (older shape), hand-edited or half-written. Never trust it:
// anything invalid is dropped or repaired so the rest of the app can rely on the types.

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isoOr = (v: unknown, fallback: string) =>
  typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : fallback

function idList(v: unknown, remap: Map<string, string>): string[] {
  if (!Array.isArray(v)) return []
  const out = new Set<string>()
  for (const item of v) {
    if (typeof item !== 'string' || item === '' || item.length > 64) continue
    out.add(remap.get(item) ?? item)
    if (out.size >= MAX_FLAGGED_IDS) break
  }
  return [...out]
}

export function sanitizeQuotesData(raw: unknown, now = new Date().toISOString()): QuotesData {
  const src = isRecord(raw) ? raw : {}

  // Custom quotes: valid text, capped lengths, unique ids, no duplicate texts, max 20.
  // An id that is not a UUID (saved where crypto.randomUUID was missing) is replaced,
  // and every reference to it follows, so the quote can sync.
  const remap = new Map<string, string>()
  const customQuotes: CustomQuote[] = []
  const seenIds = new Set<string>()
  const seenTexts = new Set<string>()
  for (const item of Array.isArray(src.customQuotes) ? src.customQuotes : []) {
    if (!isRecord(item) || typeof item.text !== 'string' || typeof item.id !== 'string') continue
    if (customQuotes.length >= MAX_CUSTOM_QUOTES) break
    const data = cleanQuoteInput({
      text: item.text,
      author: typeof item.author === 'string' ? item.author : undefined,
      source: typeof item.source === 'string' ? item.source : undefined,
    })
    const textKey = normalizeQuoteText(data.text)
    if (!data.text || seenTexts.has(textKey) || BUILT_IN_QUOTE_IDS.has(item.id)) continue
    let id = item.id
    if (!isUuid(id) || seenIds.has(id)) {
      id = newUuid()
      remap.set(item.id, id)
    }
    seenIds.add(id)
    seenTexts.add(textKey)
    const createdAt = isoOr(item.createdAt, now)
    customQuotes.push({ id, ...data, createdAt, updatedAt: isoOr(item.updatedAt, createdAt) })
  }

  const s = isRecord(src.settings) ? src.settings : {}
  const pinned = typeof s.pinnedId === 'string' ? (remap.get(s.pinnedId) ?? s.pinnedId) : null
  const settings: QuoteSettings = {
    pinnedId: pinned && pinned.length <= 64 ? pinned : null,
    onlyCustom:
      typeof s.onlyCustom === 'boolean' ? s.onlyCustom : DEFAULT_QUOTE_SETTINGS.onlyCustom,
    autoDirection:
      typeof s.autoDirection === 'boolean' ? s.autoDirection : DEFAULT_QUOTE_SETTINGS.autoDirection,
    rtl: typeof s.rtl === 'boolean' ? s.rtl : DEFAULT_QUOTE_SETTINGS.rtl,
    showSourceOnCard:
      typeof s.showSourceOnCard === 'boolean'
        ? s.showSourceOnCard
        : DEFAULT_QUOTE_SETTINGS.showSourceOnCard,
    favoritesOnly:
      typeof s.favoritesOnly === 'boolean' ? s.favoritesOnly : DEFAULT_QUOTE_SETTINGS.favoritesOnly,
    currentId:
      typeof s.currentId === 'string' && s.currentId.length > 0 && s.currentId.length <= 64
        ? (remap.get(s.currentId) ?? s.currentId)
        : null,
    currentDay: typeof s.currentDay === 'string' && DAY_RE.test(s.currentDay) ? s.currentDay : null,
  }

  const flagsUpdatedAt: Record<string, string> = {}
  if (isRecord(src.flagsUpdatedAt)) {
    for (const [id, at] of Object.entries(src.flagsUpdatedAt)) {
      if (typeof at === 'string' && !Number.isNaN(Date.parse(at))) {
        flagsUpdatedAt[remap.get(id) ?? id] = at
      }
    }
  }

  return {
    favoriteIds: idList(src.favoriteIds, remap),
    hiddenIds: idList(src.hiddenIds, remap),
    customQuotes,
    settings,
    flagsUpdatedAt,
    settingsUpdatedAt:
      typeof src.settingsUpdatedAt === 'string' && !Number.isNaN(Date.parse(src.settingsUpdatedAt))
        ? src.settingsUpdatedAt
        : null,
  }
}

/**
 * The same quotes under new ids. Needed when data kept from one account is imported
 * into another: ids are shared by every account in the database, so the copies must
 * not reuse them. Flags and the pinned / current quote follow their quote; built-in
 * quotes keep their ids.
 */
export function rekeyQuotesData(data: QuotesData, makeId: () => string): QuotesData {
  const ids = new Map(data.customQuotes.map((q) => [q.id, makeId()]))
  const re = (id: string) => ids.get(id) ?? id
  const reOrNull = (id: string | null) => (id ? re(id) : null)
  return {
    ...data,
    customQuotes: data.customQuotes.map((q) => ({ ...q, id: re(q.id) })),
    favoriteIds: data.favoriteIds.map(re),
    hiddenIds: data.hiddenIds.map(re),
    flagsUpdatedAt: Object.fromEntries(
      Object.entries(data.flagsUpdatedAt).map(([id, at]) => [re(id), at]),
    ),
    settings: {
      ...data.settings,
      pinnedId: reOrNull(data.settings.pinnedId),
      currentId: reOrNull(data.settings.currentId),
    },
  }
}
