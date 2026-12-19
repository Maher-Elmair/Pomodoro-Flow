import type { QuoteTag } from '../../data/quotes/types'
import { MAX_CUSTOM_QUOTES, type QuoteErrorReason } from '../../stores/useQuotesStore'

// Sound played when pressing quote buttons (expand, favorites, refresh and every
// action inside the expanded dialog and the quotes panel, including close and the switches).
// Must be a valid name in lib/sounds. Change it to 'click' if you have one.
export const QUOTE_CLICK_SOUND = 'notify'

// Quotation marks for right-to-left quotes (Arabic, Hebrew...).
// true  = swapped (the mark on the start side looks like ” and the one at the end like “)
// false = same glyph order as English
// Flip it if you prefer the other look.
export const SWAP_MARKS_IN_RTL = true

export const TAG_LABEL: Record<QuoteTag, string> = {
  start: 'Getting started',
  focus: 'Focus',
  rest: 'Rest',
  consistency: 'Consistency',
}

export const ERROR_MESSAGE: Record<QuoteErrorReason, string> = {
  empty: 'Enter the quote text',
  duplicate: 'This quote already exists',
  limit: `You can add up to ${MAX_CUSTOM_QUOTES} quotes. Delete one to add another.`,
}

// Small pills shown next to a quote (Custom, tag, Pinned, Hidden)
const CHIP =
  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.65rem] font-medium'
export const CHIP_NEUTRAL = `${CHIP} border-border bg-muted/50 text-muted-foreground`
export const CHIP_PRIMARY = `${CHIP} border-primary/30 bg-primary/10 text-primary`
