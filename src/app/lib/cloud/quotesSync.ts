// ─────────────────────────────────────────────────────────────────────────────
// Quotes ↔ Supabase: push one queued op, pull everything, merge into the store.
//
//   custom_quotes   → 'quote' ops          (entityId = quote uuid)
//   quote_flags     → 'quoteFlag' ops      (entityId = quote id; favorite + hidden)
//   quote_settings  → 'quoteSettings' ops  (entityId = 'self'; pin, rotation, direction…)
//
// Pushing goes through the shared sync queue (offline-safe, retried with backoff).
// Pulling is one small "fetch all three, merge, apply" step — the data is tiny (max 20
// custom quotes) — used on sign-in, on realtime events, and when the tab comes back.
// The merge rules are in quotesMerge.rules.ts; this file only talks to Supabase/store.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '@/integrations/supabase/client'
import { useQuotesStore, selectQuotesData } from '@/app/stores/useQuotesStore'
import {
  BUILT_IN_QUOTE_IDS,
  applyTextDirection,
  toTextDirection,
} from '@/app/domain/quotes/quotes.rules'
import type { CustomQuote, QuoteSettings } from '@/app/domain/quotes/quotes.types'
import {
  dbCustomQuoteRowSchema,
  dbQuoteFlagRowSchema,
  dbQuoteSettingsRowSchema,
  parseRow,
  parseRows,
} from './schemas'
import { enqueue, readQueue, type SyncOp } from './syncQueue'
import { mergePulledQuotes, type RemoteQuotes } from './quotesMerge.rules'
import { readSyncedQuoteIds, writeSyncedQuoteIds } from './syncedQuoteIds'

// ── Payloads carried by queued ops ──────────────────────────────────────────

export interface QuoteFlagPayload {
  quoteId: string
  isFavorite: boolean
  isHidden: boolean
  updatedAt: string
}

export interface QuoteSettingsPayload {
  settings: QuoteSettings
  updatedAt: string
}

// ── Push (apply a single queued op) ─────────────────────────────────────────

export async function pushQuoteOp(userId: string, op: SyncOp): Promise<void> {
  if (op.type === 'delete') {
    const { error } = await supabase
      .from('custom_quotes')
      .delete()
      .eq('id', op.entityId)
      .eq('user_id', userId)
    if (error) throw error
    return
  }
  // create and update both send the full row; the database keeps the newest
  // `updated_at` (ignore_stale_update), so a late retry can't undo a newer edit.
  const q = op.payload as CustomQuote
  const { error } = await supabase.from('custom_quotes').upsert(
    {
      id: q.id,
      user_id: userId,
      text: q.text,
      author: q.author,
      source: q.source ?? null,
      created_at: q.createdAt,
      updated_at: q.updatedAt,
    },
    { onConflict: 'id' },
  )
  if (error) throw error
}

export async function pushQuoteFlagOp(userId: string, op: SyncOp): Promise<void> {
  if (op.type === 'delete') {
    const { error } = await supabase
      .from('quote_flags')
      .delete()
      .eq('user_id', userId)
      .eq('quote_id', op.entityId)
    if (error) throw error
    return
  }
  const f = op.payload as QuoteFlagPayload
  const { error } = await supabase.from('quote_flags').upsert(
    {
      user_id: userId,
      quote_id: f.quoteId,
      is_favorite: f.isFavorite,
      is_hidden: f.isHidden,
      updated_at: f.updatedAt,
    },
    { onConflict: 'user_id,quote_id' },
  )
  if (error) throw error
}

export async function pushQuoteSettingsOp(userId: string, op: SyncOp): Promise<void> {
  if (op.type === 'delete') return
  const p = op.payload as QuoteSettingsPayload
  const { error } = await supabase.from('quote_settings').upsert(
    {
      user_id: userId,
      pinned_id: p.settings.pinnedId,
      only_custom: p.settings.onlyCustom,
      text_direction: toTextDirection(p.settings),
      show_source_on_card: p.settings.showSourceOnCard,
      favorites_only: p.settings.favoritesOnly,
      current_id: p.settings.currentId,
      current_day: p.settings.currentDay,
      updated_at: p.updatedAt,
    },
    { onConflict: 'user_id' },
  )
  if (error) throw error
}

// ── Pull (server → local) ───────────────────────────────────────────────────

async function pullQuotes(localSettings: QuoteSettings): Promise<RemoteQuotes> {
  const [quotesRes, flagsRes, settingsRes] = await Promise.all([
    supabase.from('custom_quotes').select('*').order('created_at', { ascending: true }),
    supabase.from('quote_flags').select('*').limit(1000),
    supabase.from('quote_settings').select('*').maybeSingle(),
  ])
  // RLS limits every select to the signed-in user's rows, so no user_id filter is needed.
  if (quotesRes.error) throw quotesRes.error
  if (flagsRes.error) throw flagsRes.error
  if (settingsRes.error) throw settingsRes.error

  const customQuotes = parseRows(dbCustomQuoteRowSchema, quotesRes.data ?? [], 'custom_quote').map(
    (r): CustomQuote => ({
      id: r.id,
      text: r.text,
      author: r.author ?? '',
      source: r.source ?? undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }),
  )
  const flags = parseRows(dbQuoteFlagRowSchema, flagsRes.data ?? [], 'quote_flag').map((r) => ({
    quoteId: r.quote_id,
    isFavorite: r.is_favorite,
    isHidden: r.is_hidden,
    updatedAt: r.updated_at,
  }))
  const row = parseRow(dbQuoteSettingsRowSchema, settingsRes.data, 'quote_settings')
  const settings = row
    ? {
        settings: {
          pinnedId: row.pinned_id,
          onlyCustom: row.only_custom,
          showSourceOnCard: row.show_source_on_card,
          favoritesOnly: row.favorites_only,
          currentId: row.current_id,
          currentDay: row.current_day ? row.current_day.slice(0, 10) : null,
          ...applyTextDirection(localSettings, row.text_direction),
        },
        updatedAt: row.updated_at,
      }
    : null
  return { customQuotes, flags, settings }
}

// ── Lifecycle: bound to the signed-in user by sync.ts ───────────────────────

let bound: { userId: string; requestFlush: () => void } | null = null
let running: Promise<void> | null = null
let rerun = false
let lastWarning = ''

/** Called by sync.ts when a sync pass starts. `requestFlush` sends queued ops soon. */
export function bindQuotesSync(userId: string, requestFlush: () => void): void {
  bound = { userId, requestFlush }
}

export function unbindQuotesSync(): void {
  bound = null
}

function warnOnce(error: unknown): void {
  const e = error as { message?: unknown; code?: unknown } | null
  const message = typeof e?.message === 'string' ? e.message : String(error)
  const code = typeof e?.code === 'string' ? ` [${e.code}]` : ''
  const hint =
    e?.code === 'PGRST205' || e?.code === '42P01'
      ? ' — run supabase/migrations/20261216000000_quotes_sync.sql on the project'
      : ''
  const text = `[sync] quotes pull failed: ${message}${code}${hint}`
  if (text === lastWarning) return
  lastWarning = text
  console.warn(text)
}

async function pullAndApply(userId: string): Promise<void> {
  const remote = await pullQuotes(useQuotesStore.getState().settings)
  // The account may have changed while the request was in flight
  if (bound?.userId !== userId) return

  // From here on everything is synchronous, so the store can't change under us.
  const local = selectQuotesData(useQuotesStore.getState())
  const queue = readQueue(userId)
  const idsOf = (entity: SyncOp['entity']) =>
    new Set(queue.filter((o) => o.entity === entity).map((o) => o.entityId))

  const plan = mergePulledQuotes({
    remote,
    local,
    syncedQuoteIds: readSyncedQuoteIds(userId),
    pending: {
      quotes: idsOf('quote'),
      flags: idsOf('quoteFlag'),
      settings: queue.some((o) => o.entity === 'quoteSettings'),
    },
    builtInIds: BUILT_IN_QUOTE_IDS,
  })

  if (JSON.stringify(local) !== JSON.stringify(plan.data)) {
    useQuotesStore.setState(plan.data)
  }

  // Refresh the "known on the server" set: what the server has now, plus ids a push
  // finished while this pull was in flight (still present locally).
  const finalIds = new Set(plan.data.customQuotes.map((q) => q.id))
  const synced = new Set(remote.customQuotes.map((q) => q.id))
  readSyncedQuoteIds(userId).forEach((id) => {
    if (finalIds.has(id)) synced.add(id)
  })
  writeSyncedQuoteIds(userId, synced)

  // Local rows the server lacks (or has older) go up through the normal queue.
  let queued = false
  for (const q of plan.quotesToPush) {
    enqueue(userId, {
      entity: 'quote',
      type: 'create',
      entityId: q.id,
      payload: q,
      clientUpdatedAt: q.updatedAt,
    })
    queued = true
  }
  for (const quoteId of plan.flagsToPush) {
    const payload: QuoteFlagPayload = {
      quoteId,
      isFavorite: plan.data.favoriteIds.includes(quoteId),
      isHidden: plan.data.hiddenIds.includes(quoteId),
      updatedAt: plan.data.flagsUpdatedAt[quoteId],
    }
    enqueue(userId, {
      entity: 'quoteFlag',
      type: 'update',
      entityId: quoteId,
      payload,
      clientUpdatedAt: payload.updatedAt,
    })
    queued = true
  }
  if (plan.pushSettings) {
    const updatedAt = plan.data.settingsUpdatedAt ?? new Date().toISOString()
    const payload: QuoteSettingsPayload = { settings: plan.data.settings, updatedAt }
    enqueue(userId, {
      entity: 'quoteSettings',
      type: 'update',
      entityId: 'self',
      payload,
      clientUpdatedAt: updatedAt,
    })
    queued = true
  }
  if (queued) bound.requestFlush()
}

/**
 * Fetch the account's quotes and merge them into the store. Safe to call at any
 * time and as often as needed: overlapping calls collapse into one follow-up run,
 * and failures only log (quotes must never break the rest of the sync).
 */
export function syncQuotesFromCloud(userId: string): Promise<void> {
  if (bound?.userId !== userId) return Promise.resolve()
  if (running) {
    rerun = true
    return running
  }
  running = (async () => {
    try {
      do {
        rerun = false
        await pullAndApply(userId)
      } while (rerun && bound?.userId === userId)
    } catch (e) {
      warnOnce(e)
    } finally {
      running = null
    }
  })()
  return running
}
