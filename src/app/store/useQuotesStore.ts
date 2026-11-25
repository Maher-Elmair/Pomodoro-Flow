import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { quotes as builtInQuotes } from '../data/quotes/en'
import type { Quote } from '../data/quotes/types'

// ── Rules for custom quotes. They are enforced HERE (not in the UI), so every screen,
//    and a future Supabase sync, follows the same rules. ─────────────────────────────
export const MAX_CUSTOM_QUOTES = 20
export const MAX_QUOTE_LENGTH = 280
export const MAX_AUTHOR_LENGTH = 60
export const MAX_SOURCE_LENGTH = 80

// A quote written by the user. UUID id + timestamps make it ready for syncing later.
export type CustomQuote = Quote & {
  createdAt: string
  updatedAt: string
}

export type QuoteSettings = {
  // Id of the quote pinned on the card (null = normal rotation)
  pinnedId: string | null
  // Rotate only through the quotes the user added
  onlyCustom: boolean
  // Detect the text direction from the quote itself. When off, `rtl` decides.
  autoDirection: boolean
  rtl: boolean
  // Add the source after the author on the card
  showSourceOnCard: boolean
}

// Plain JSON only: this is exactly what is persisted (and what will be synced later).
export type QuotesData = {
  favoriteIds: string[]
  // Quotes (built-in or custom) excluded from the card rotation
  hiddenIds: string[]
  customQuotes: CustomQuote[]
  settings: QuoteSettings
}

export type NewCustomQuote = {
  text: string
  author?: string
  source?: string
}

export type QuoteErrorReason = 'empty' | 'duplicate' | 'limit'

export type QuoteResult = { ok: true; quote: CustomQuote } | { ok: false; reason: QuoteErrorReason }

// Everything needed to put a deleted quote back exactly as it was (used by the Undo toast)
export type RemovedQuote = {
  quote: CustomQuote
  index: number
  wasFavorite: boolean
  wasHidden: boolean
  wasPinned: boolean
}

type QuotesActions = {
  toggleFavorite: (id: string) => void
  toggleHidden: (id: string) => void
  addCustomQuote: (input: NewCustomQuote) => QuoteResult
  updateCustomQuote: (id: string, patch: NewCustomQuote) => QuoteResult
  removeCustomQuote: (id: string) => RemovedQuote | undefined
  // Returns false when the quote can't come back (limit reached, or it already exists)
  restoreCustomQuote: (removed: RemovedQuote) => boolean
  updateSettings: (patch: Partial<QuoteSettings>) => void
}

export const DEFAULT_QUOTE_SETTINGS: QuoteSettings = {
  pinnedId: null,
  onlyCustom: false,
  autoDirection: true,
  rtl: false,
  showSourceOnCard: false,
}

const initialData: QuotesData = {
  favoriteIds: [],
  hiddenIds: [],
  customQuotes: [],
  settings: DEFAULT_QUOTE_SETTINGS,
}

// randomUUID only exists in secure contexts (https / localhost), so keep a fallback
const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

// Same quote typed with different spacing or letter case counts as a duplicate
const normalize = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()

const clean = (input: NewCustomQuote) => ({
  text: input.text.trim().slice(0, MAX_QUOTE_LENGTH),
  author: (input.author ?? '').trim().slice(0, MAX_AUTHOR_LENGTH),
  source: (input.source ?? '').trim().slice(0, MAX_SOURCE_LENGTH) || undefined,
})

function isDuplicate(text: string, custom: CustomQuote[], ignoreId?: string) {
  const key = normalize(text)
  return (
    builtInQuotes.some((q) => normalize(q.text) === key) ||
    custom.some((q) => q.id !== ignoreId && normalize(q.text) === key)
  )
}

// ── Syncing with Supabase later ──────────────────────────────────────────────────────
// Every custom quote already has a UUID and createdAt/updatedAt, and all other state is
// plain JSON (id lists + settings). When you add Supabase:
//   1. load the rows into this store after sign-in (useQuotesStore.setState({...})),
//   2. push changes from the actions below (or from useQuotesStore.subscribe),
//   3. resolve conflicts by `updatedAt`.
// Bump `version` and add a `migrate` function below if the saved shape ever changes.
export const useQuotesStore = create<QuotesData & QuotesActions>()(
  persist(
    (set, get) => ({
      ...initialData,

      toggleFavorite: (id) =>
        set((s) => ({
          favoriteIds: s.favoriteIds.includes(id)
            ? s.favoriteIds.filter((x) => x !== id)
            : [...s.favoriteIds, id],
        })),

      toggleHidden: (id) =>
        set((s) => ({
          hiddenIds: s.hiddenIds.includes(id)
            ? s.hiddenIds.filter((x) => x !== id)
            : [...s.hiddenIds, id],
        })),

      addCustomQuote: (input) => {
        const { customQuotes } = get()
        const data = clean(input)
        if (!data.text) return { ok: false, reason: 'empty' }
        if (customQuotes.length >= MAX_CUSTOM_QUOTES) return { ok: false, reason: 'limit' }
        if (isDuplicate(data.text, customQuotes)) return { ok: false, reason: 'duplicate' }

        const now = new Date().toISOString()
        const quote: CustomQuote = { id: newId(), ...data, createdAt: now, updatedAt: now }
        set({ customQuotes: [...customQuotes, quote] })
        return { ok: true, quote }
      },

      updateCustomQuote: (id, input) => {
        const { customQuotes } = get()
        const current = customQuotes.find((q) => q.id === id)
        if (!current) return { ok: false, reason: 'empty' }
        const data = clean(input)
        if (!data.text) return { ok: false, reason: 'empty' }
        if (isDuplicate(data.text, customQuotes, id)) return { ok: false, reason: 'duplicate' }

        const quote: CustomQuote = { ...current, ...data, updatedAt: new Date().toISOString() }
        set({ customQuotes: customQuotes.map((q) => (q.id === id ? quote : q)) })
        return { ok: true, quote }
      },

      // Also cleans every place that references the quote id.
      // Returns a snapshot so the caller can offer Undo.
      removeCustomQuote: (id) => {
        const s = get()
        const index = s.customQuotes.findIndex((q) => q.id === id)
        if (index === -1) return undefined
        const removed: RemovedQuote = {
          quote: s.customQuotes[index],
          index,
          wasFavorite: s.favoriteIds.includes(id),
          wasHidden: s.hiddenIds.includes(id),
          wasPinned: s.settings.pinnedId === id,
        }
        set({
          customQuotes: s.customQuotes.filter((q) => q.id !== id),
          favoriteIds: s.favoriteIds.filter((x) => x !== id),
          hiddenIds: s.hiddenIds.filter((x) => x !== id),
          settings: removed.wasPinned ? { ...s.settings, pinnedId: null } : s.settings,
        })
        return removed
      },

      restoreCustomQuote: ({ quote, index, wasFavorite, wasHidden, wasPinned }) => {
        const s = get()
        if (s.customQuotes.length >= MAX_CUSTOM_QUOTES) return false
        if (s.customQuotes.some((q) => q.id === quote.id)) return false
        if (isDuplicate(quote.text, s.customQuotes)) return false

        const customQuotes = [...s.customQuotes]
        customQuotes.splice(Math.min(index, customQuotes.length), 0, quote)
        set({
          customQuotes,
          favoriteIds: wasFavorite ? [...s.favoriteIds, quote.id] : s.favoriteIds,
          hiddenIds: wasHidden ? [...s.hiddenIds, quote.id] : s.hiddenIds,
          settings: wasPinned ? { ...s.settings, pinnedId: quote.id } : s.settings,
        })
        return true
      },

      updateSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
    }),
    {
      name: 'focusflow-quotes',
      version: 1,
      // Persist data only, never the actions
      partialize: (s): QuotesData => ({
        favoriteIds: s.favoriteIds,
        hiddenIds: s.hiddenIds,
        customQuotes: s.customQuotes,
        settings: s.settings,
      }),
      // Merge settings key by key, so settings added in future versions get their defaults.
      // Lists missing from older saves fall back to the initial empty ones.
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<QuotesData>
        return {
          ...current,
          ...saved,
          settings: { ...current.settings, ...saved.settings },
        }
      },
    },
  ),
)

export function resolveDirection(settings: QuoteSettings): 'auto' | 'ltr' | 'rtl' {
  if (settings.autoDirection) return 'auto'
  return settings.rtl ? 'rtl' : 'ltr'
}
