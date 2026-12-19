// Optional category. Used later to pick quotes by context (e.g. 'rest' during breaks).
export type QuoteTag = 'start' | 'focus' | 'rest' | 'consistency'

export type Quote = {
  // Stable unique id. Never reuse or change an id once it is published:
  // favorites and the pinned quote are saved by id.
  id: string
  text: string
  // Can be an empty string for custom quotes written without an author
  author: string
  tag?: QuoteTag
  // The line shown under the author (book, speech, a short note...)
  source?: string
}
