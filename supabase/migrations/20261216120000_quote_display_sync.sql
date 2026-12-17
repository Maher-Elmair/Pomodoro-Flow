-- =====================================================================
-- Quote display sync: the quote shown on the card is now the same on every
-- device of the account.
--
--   current_id      the quote the user last picked (Next / chosen from the list)
--   current_day     the day that pick was made; on another day the card goes back
--                   to the shared "quote of the day"
--   favorites_only  the "favorites only" filter of the card
--
-- All three live on the existing quote_settings row, so they sync with the rest of
-- the quote settings (same last-write-wins rule, same realtime channel).
-- Safe to run more than once.
-- =====================================================================

ALTER TABLE public.quote_settings
  ADD COLUMN IF NOT EXISTS current_id text,
  ADD COLUMN IF NOT EXISTS current_day date,
  ADD COLUMN IF NOT EXISTS favorites_only boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'quote_settings_current_id_len'
  ) THEN
    ALTER TABLE public.quote_settings
      ADD CONSTRAINT quote_settings_current_id_len
      CHECK (current_id IS NULL OR char_length(current_id) BETWEEN 1 AND 64);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
