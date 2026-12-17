// Custom-quote ids known to exist on the server — see syncedIds.ts for why this exists.

import { createSyncedIdStore } from './syncedIds'

const store = createSyncedIdStore('focusflow:syncedQuoteIds:')

export const readSyncedQuoteIds = store.read
export const writeSyncedQuoteIds = store.write
export const addSyncedQuoteId = store.add
