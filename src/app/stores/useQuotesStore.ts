import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { enqueueOp } from '../lib/cloud/sync'
import type { QuoteFlagPayload, QuoteSettingsPayload } from '../lib/cloud/quotesSync'
import { newUuid } from '../lib/uuid'
import {
  DEFAULT_QUOTE_SETTINGS,
  EMPTY_QUOTES_DATA,
  MAX_AUTHOR_LENGTH,
  MAX_CUSTOM_QUOTES,
  MAX_QUOTE_LENGTH,
  MAX_SOURCE_LENGTH,
  cleanQuoteInput,
  isDuplicateQuote,
  sanitizeQuotesData,
} from '../domain/quotes/quotes.rules'
import type {
  CustomQuote,
  NewCustomQuote,
  QuoteResult,
  QuoteSettings,
  QuotesData,
  RemovedQuote,
} from '../domain/quotes/quotes.types'

// The rules and types live in `domain/quotes`; they are re-exported here so every
// component keeps importing them from the store, as before.
export {
  DEFAULT_QUOTE_SETTINGS,
  MAX_AUTHOR_LENGTH,
  MAX_CUSTOM_QUOTES,
  MAX_QUOTE_LENGTH,
  MAX_SOURCE_LENGTH,
}
export type {
  CustomQuote,
  NewCustomQuote,
  QuoteErrorReason,
  QuoteResult,
  QuoteSettings,
  QuotesData,
  RemovedQuote,
} from '../domain/quotes/quotes.types'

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

export type QuotesState = QuotesData & QuotesActions

/** The plain-JSON part of the store: exactly what is persisted and synced. */
export const selectQuotesData = (s: QuotesData): QuotesData => ({
  favoriteIds: s.favoriteIds,
  hiddenIds: s.hiddenIds,
  customQuotes: s.customQuotes,
  settings: s.settings,
  flagsUpdatedAt: s.flagsUpdatedAt,
  settingsUpdatedAt: s.settingsUpdatedAt,
})

// ── Cloud sync ───────────────────────────────────────────────────────────────────────
// Every change below also queues an op for Supabase (see lib/cloud/quotesSync.ts).
// While signed out, `enqueueOp` queues the change for the account that still owns the
// device (it is sent at that account's next sign-in). A guest's quotes, or any quotes
// with cloud sync off, simply stay on the device; on sign-in the pull step uploads
// whatever the cloud lacks.

const nowIso = () => new Date().toISOString()

function queueQuote(type: 'create' | 'update', quote: CustomQuote) {
  enqueueOp('quote', type, quote.id, quote)
}

function queueFlag(s: QuotesData, quoteId: string) {
  const payload: QuoteFlagPayload = {
    quoteId,
    isFavorite: s.favoriteIds.includes(quoteId),
    isHidden: s.hiddenIds.includes(quoteId),
    updatedAt: s.flagsUpdatedAt[quoteId] ?? nowIso(),
  }
  enqueueOp('quoteFlag', 'update', quoteId, payload)
}

function queueSettings(s: QuotesData) {
  const payload: QuoteSettingsPayload = {
    settings: s.settings,
    updatedAt: s.settingsUpdatedAt ?? nowIso(),
  }
  enqueueOp('quoteSettings', 'update', 'self', payload)
}

// ── Local persistence ───────────────────────────────────────────────────────────────
// Saved in localStorage under `focusflow-quotes`. Whatever is read back is validated
// (sanitizeQuotesData), so an old, edited or damaged save can never crash the app.
// Bump `version` and extend `migrate` whenever the saved shape changes:
//   v1 → v2: added `flagsUpdatedAt` and `settingsUpdatedAt` (needed for cloud sync)
export const useQuotesStore = create<QuotesState>()(
  persist(
    (set, get) => ({
      ...EMPTY_QUOTES_DATA,

      toggleFavorite: (id) => {
        set((s) => ({
          favoriteIds: s.favoriteIds.includes(id)
            ? s.favoriteIds.filter((x) => x !== id)
            : [...s.favoriteIds, id],
          flagsUpdatedAt: { ...s.flagsUpdatedAt, [id]: nowIso() },
        }))
        queueFlag(get(), id)
      },

      toggleHidden: (id) => {
        set((s) => ({
          hiddenIds: s.hiddenIds.includes(id)
            ? s.hiddenIds.filter((x) => x !== id)
            : [...s.hiddenIds, id],
          flagsUpdatedAt: { ...s.flagsUpdatedAt, [id]: nowIso() },
        }))
        queueFlag(get(), id)
      },

      addCustomQuote: (input) => {
        const { customQuotes } = get()
        const data = cleanQuoteInput(input)
        if (!data.text) return { ok: false, reason: 'empty' }
        if (customQuotes.length >= MAX_CUSTOM_QUOTES) return { ok: false, reason: 'limit' }
        if (isDuplicateQuote(data.text, customQuotes)) return { ok: false, reason: 'duplicate' }

        const now = nowIso()
        const quote: CustomQuote = { id: newUuid(), ...data, createdAt: now, updatedAt: now }
        set({ customQuotes: [...customQuotes, quote] })
        queueQuote('create', quote)
        return { ok: true, quote }
      },

      updateCustomQuote: (id, input) => {
        const { customQuotes } = get()
        const current = customQuotes.find((q) => q.id === id)
        if (!current) return { ok: false, reason: 'empty' }
        const data = cleanQuoteInput(input)
        if (!data.text) return { ok: false, reason: 'empty' }
        if (isDuplicateQuote(data.text, customQuotes, id)) return { ok: false, reason: 'duplicate' }

        const quote: CustomQuote = { ...current, ...data, updatedAt: nowIso() }
        set({ customQuotes: customQuotes.map((q) => (q.id === id ? quote : q)) })
        queueQuote('update', quote)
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
        const flagsUpdatedAt = { ...s.flagsUpdatedAt }
        delete flagsUpdatedAt[id]
        set({
          customQuotes: s.customQuotes.filter((q) => q.id !== id),
          favoriteIds: s.favoriteIds.filter((x) => x !== id),
          hiddenIds: s.hiddenIds.filter((x) => x !== id),
          flagsUpdatedAt,
          settings: removed.wasPinned ? { ...s.settings, pinnedId: null } : s.settings,
          settingsUpdatedAt: removed.wasPinned ? nowIso() : s.settingsUpdatedAt,
        })
        enqueueOp('quote', 'delete', id, {})
        // Drops any flag change still waiting to be sent (the database also removes the
        // flags of a deleted quote, this just keeps the queue from re-creating them).
        enqueueOp('quoteFlag', 'delete', id, {})
        if (removed.wasPinned) queueSettings(get())
        return removed
      },

      restoreCustomQuote: ({ quote, index, wasFavorite, wasHidden, wasPinned }) => {
        const s = get()
        if (s.customQuotes.length >= MAX_CUSTOM_QUOTES) return false
        if (s.customQuotes.some((q) => q.id === quote.id)) return false
        if (isDuplicateQuote(quote.text, s.customQuotes)) return false

        const customQuotes = [...s.customQuotes]
        customQuotes.splice(Math.min(index, customQuotes.length), 0, quote)
        const flagged = wasFavorite || wasHidden
        set({
          customQuotes,
          favoriteIds: wasFavorite ? [...s.favoriteIds, quote.id] : s.favoriteIds,
          hiddenIds: wasHidden ? [...s.hiddenIds, quote.id] : s.hiddenIds,
          flagsUpdatedAt: flagged
            ? { ...s.flagsUpdatedAt, [quote.id]: nowIso() }
            : s.flagsUpdatedAt,
          settings: wasPinned ? { ...s.settings, pinnedId: quote.id } : s.settings,
          settingsUpdatedAt: wasPinned ? nowIso() : s.settingsUpdatedAt,
        })
        queueQuote('create', quote)
        if (flagged) queueFlag(get(), quote.id)
        if (wasPinned) queueSettings(get())
        return true
      },

      updateSettings: (patch) => {
        const current = get().settings
        const changed = (Object.keys(patch) as (keyof QuoteSettings)[]).some(
          (k) => patch[k] !== current[k],
        )
        if (!changed) return
        set({ settings: { ...current, ...patch }, settingsUpdatedAt: nowIso() })
        queueSettings(get())
      },
    }),
    {
      name: 'focusflow-quotes',
      version: 2,
      // Persist data only, never the actions
      partialize: (s): QuotesData => selectQuotesData(s),
      // Older saves (v1 has no timestamps) are completed by sanitizeQuotesData in `merge`.
      migrate: (persisted) => persisted as QuotesData,
      // Never trust what was read back: repair it, and fall back to defaults per field.
      merge: (persisted, current) => ({ ...current, ...sanitizeQuotesData(persisted) }),
    },
  ),
)

/**
 * Back to the signed-out defaults. Used when the device switches to another account (or
 * the signed-in account signs out): this device-wide store belongs to one account at a
 * time and must never be uploaded into another. Bypasses the actions on purpose, so no
 * cloud op is queued while the data is dropped.
 */
export function resetQuotesState(): void {
  useQuotesStore.setState({ ...EMPTY_QUOTES_DATA })
}

// Another tab saved quotes: load them, instead of overwriting them with this tab's
// older copy on the next change (the same protection the main store has).
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === 'focusflow-quotes') void useQuotesStore.persist.rehydrate()
  })
}

export function resolveDirection(settings: QuoteSettings): 'auto' | 'ltr' | 'rtl' {
  if (settings.autoDirection) return 'auto'
  return settings.rtl ? 'rtl' : 'ltr'
}
