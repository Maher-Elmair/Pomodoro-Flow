import type { Quote } from '@/app/data/quotes/types'

// A quote written by the user. UUID id + timestamps make it ready for syncing.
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
  // The card shows only favorite quotes
  favoritesOnly: boolean
  // The quote the user last picked, and the day (YYYY-MM-DD) they picked it. Another
  // day, the card goes back to the quote of the day. Synced, so every device of the
  // account shows the same quote.
  currentId: string | null
  currentDay: string | null
}

// Plain JSON only: this is exactly what is persisted (and what is synced).
export type QuotesData = {
  favoriteIds: string[]
  // Quotes (built-in or custom) excluded from the card rotation
  hiddenIds: string[]
  customQuotes: CustomQuote[]
  settings: QuoteSettings
  // When each quote's favorite/hidden flags last changed (quote id → ISO time).
  // Needed to resolve conflicts with the cloud copy flag by flag.
  flagsUpdatedAt: Record<string, string>
  // When `settings` last changed on this device (null = never touched)
  settingsUpdatedAt: string | null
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

// Text direction as the cloud stores it (one value instead of two booleans)
export type QuoteTextDirection = 'auto' | 'ltr' | 'rtl'
