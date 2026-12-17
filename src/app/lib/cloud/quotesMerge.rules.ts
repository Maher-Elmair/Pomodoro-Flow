// ─────────────────────────────────────────────────────────────────────────────
// Quotes pull/merge rules (pure).
//
// Three kinds of data sync independently, each with its own conflict rule:
//  • custom quotes   — one row each; last-write-wins on `updatedAt`. A local row the
//                      server lacks is ambiguous (new offline, or deleted on another
//                      device): `syncedIds` resolves it, exactly like tasks.
//  • quote flags     — favorite / hidden, one row per quote id; last-write-wins per
//                      quote, so two devices flagging different quotes never clash.
//  • quote settings  — one row per user (pin, rotation, direction…); last-write-wins.
// Anything still waiting in the sync queue is newer than the server by definition,
// so it always wins and is never overwritten by a pull.
// Kept free of Supabase/store imports so the behaviour is unit-testable.
// ─────────────────────────────────────────────────────────────────────────────

import { MAX_CUSTOM_QUOTES } from '@/app/domain/quotes/quotes.rules'
import type { CustomQuote, QuoteSettings, QuotesData } from '@/app/domain/quotes/quotes.types'
import { remoteSettingsWin } from './settingsLww'

export interface RemoteQuoteFlag {
  quoteId: string
  isFavorite: boolean
  isHidden: boolean
  updatedAt: string
}

export interface RemoteQuoteSettings {
  settings: QuoteSettings
  updatedAt: string
}

export interface RemoteQuotes {
  customQuotes: CustomQuote[]
  flags: RemoteQuoteFlag[]
  settings: RemoteQuoteSettings | null
}

/** Ids of rows that still have an unsent local change in the sync queue. */
export interface PendingQuoteOps {
  quotes: ReadonlySet<string>
  flags: ReadonlySet<string>
  settings: boolean
}

export interface QuotesMergePlan {
  /** The state the store should hold after this pull. */
  data: QuotesData
  /** Local quotes dropped because the server no longer has a previously synced id. */
  remoteDeletedIds: string[]
  /** Local quotes the server lacks or has an older copy of — push as `create`. */
  quotesToPush: CustomQuote[]
  /** Quote ids whose local flags must be pushed (server lacks them or is older). */
  flagsToPush: string[]
  /** Local settings must be pushed (server has none or an older copy). */
  pushSettings: boolean
}

const ms = (v: string | null | undefined): number => {
  if (!v) return 0
  const t = Date.parse(v)
  return Number.isNaN(t) ? 0 : t
}

function mergeQuotes(
  remote: CustomQuote[],
  local: CustomQuote[],
  syncedIds: ReadonlySet<string>,
  pending: ReadonlySet<string>,
) {
  const remoteById = new Map(remote.map((q) => [q.id, q]))
  const localById = new Map(local.map((q) => [q.id, q]))
  const remoteDeletedIds: string[] = []
  const quotesToPush: CustomQuote[] = []
  const merged = new Map<string, CustomQuote>()

  for (const r of remote) {
    const l = localById.get(r.id)
    if (pending.has(r.id)) {
      // Unsent local change (an edit — or a delete, in which case `l` is missing and
      // the row must stay gone) is newer than what the server holds.
      if (l) merged.set(r.id, l)
    } else if (!l) {
      merged.set(r.id, r)
    } else if (ms(r.updatedAt) >= ms(l.updatedAt)) {
      merged.set(r.id, r)
    } else {
      merged.set(r.id, l)
      quotesToPush.push(l)
    }
  }

  for (const l of local) {
    if (remoteById.has(l.id)) continue
    if (pending.has(l.id)) {
      merged.set(l.id, l) // create still waiting to be sent
    } else if (syncedIds.has(l.id)) {
      remoteDeletedIds.push(l.id) // was on the server, now gone: deleted elsewhere
    } else {
      merged.set(l.id, l) // authored offline / before sync existed
      quotesToPush.push(l)
    }
  }

  // Creation order, the same on every device. Two devices can each add quotes while
  // offline; the 20-quote rule (also enforced by the database) keeps the oldest 20.
  const list = [...merged.values()]
    .sort((a, b) => ms(a.createdAt) - ms(b.createdAt) || a.id.localeCompare(b.id))
    .slice(0, MAX_CUSTOM_QUOTES)
  const kept = new Set(list.map((q) => q.id))
  return {
    customQuotes: list,
    remoteDeletedIds,
    quotesToPush: quotesToPush.filter((q) => kept.has(q.id)),
  }
}

function mergeFlags(
  remote: RemoteQuoteFlag[],
  local: QuotesData,
  knownIds: ReadonlySet<string>,
  pending: ReadonlySet<string>,
  now: string,
) {
  const remoteById = new Map(remote.map((f) => [f.quoteId, f]))
  const localFav = new Set(local.favoriteIds)
  const localHid = new Set(local.hiddenIds)
  const ids = new Set<string>([
    ...remote.map((f) => f.quoteId),
    ...local.favoriteIds,
    ...local.hiddenIds,
    ...Object.keys(local.flagsUpdatedAt),
  ])

  const favorite = new Set<string>()
  const hidden = new Set<string>()
  const flagsUpdatedAt: Record<string, string> = {}
  const flagsToPush: string[] = []

  for (const id of ids) {
    // A flag on a quote that no longer exists anywhere is meaningless: drop it.
    if (!knownIds.has(id)) continue
    const r = remoteById.get(id)
    const hasLocal = localFav.has(id) || localHid.has(id) || id in local.flagsUpdatedAt
    const localAt = local.flagsUpdatedAt[id]

    let fav: boolean
    let hid: boolean
    let at: string | undefined
    if (pending.has(id) || (hasLocal && (!r || ms(r.updatedAt) < ms(localAt)))) {
      fav = localFav.has(id)
      hid = localHid.has(id)
      at = localAt ?? now // data from before timestamps existed counts as "just now"
      if (!pending.has(id)) flagsToPush.push(id)
    } else if (r) {
      fav = r.isFavorite
      hid = r.isHidden
      at = r.updatedAt
    } else {
      continue
    }
    if (fav) favorite.add(id)
    if (hid) hidden.add(id)
    if (at) flagsUpdatedAt[id] = at
  }

  // Keep this device's order, then add what arrived from the cloud
  const order = (localList: string[], set: Set<string>) => [
    ...localList.filter((id) => set.has(id)),
    ...[...set].filter((id) => !localList.includes(id)).sort(),
  ]
  return {
    favoriteIds: order(local.favoriteIds, favorite),
    hiddenIds: order(local.hiddenIds, hidden),
    flagsUpdatedAt,
    flagsToPush,
  }
}

function mergeSettings(
  remote: RemoteQuoteSettings | null,
  local: QuotesData,
  pending: boolean,
): { settings: QuoteSettings; settingsUpdatedAt: string | null; pushSettings: boolean } {
  const keep = { settings: local.settings, settingsUpdatedAt: local.settingsUpdatedAt }
  if (pending) return { ...keep, pushSettings: false }
  if (!remote) return { ...keep, pushSettings: local.settingsUpdatedAt !== null }
  if (remoteSettingsWin(local.settingsUpdatedAt, remote.updatedAt)) {
    return { settings: remote.settings, settingsUpdatedAt: remote.updatedAt, pushSettings: false }
  }
  return { ...keep, pushSettings: true }
}

export function mergePulledQuotes(input: {
  remote: RemoteQuotes
  local: QuotesData
  syncedQuoteIds: ReadonlySet<string>
  pending: PendingQuoteOps
  /** Ids of the built-in quotes (custom ids are added from the merge result). */
  builtInIds: ReadonlySet<string>
  now?: string
}): QuotesMergePlan {
  const { remote, local, syncedQuoteIds, pending, builtInIds } = input
  const now = input.now ?? new Date().toISOString()

  const quotes = mergeQuotes(
    remote.customQuotes,
    local.customQuotes,
    syncedQuoteIds,
    pending.quotes,
  )
  const known = new Set<string>([...builtInIds, ...quotes.customQuotes.map((q) => q.id)])
  const flags = mergeFlags(remote.flags, local, known, pending.flags, now)
  const settings = mergeSettings(remote.settings, local, pending.settings)

  // A pin on a quote that was deleted on another device must not linger
  const pinnedId =
    settings.settings.pinnedId && known.has(settings.settings.pinnedId)
      ? settings.settings.pinnedId
      : null

  return {
    data: {
      customQuotes: quotes.customQuotes,
      favoriteIds: flags.favoriteIds,
      hiddenIds: flags.hiddenIds,
      flagsUpdatedAt: flags.flagsUpdatedAt,
      settings: { ...settings.settings, pinnedId },
      settingsUpdatedAt: settings.settingsUpdatedAt,
    },
    remoteDeletedIds: quotes.remoteDeletedIds,
    quotesToPush: quotes.quotesToPush,
    flagsToPush: flags.flagsToPush,
    pushSettings: settings.pushSettings,
  }
}
