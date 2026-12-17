-- =====================================================================
-- Quotes sync: custom quotes, per-quote flags (favorite / hidden) and the
-- per-user quote settings (pin, rotation, text direction, source on card).
--
--   custom_quotes   one row per quote the user wrote          (max 20 per user)
--   quote_flags     one row per quote id the user flagged     (built-in ids like 'q001'
--                   or a custom quote's uuid, so quote_id is text, not a foreign key)
--   quote_settings  one row per user
--   quote_stats     read-only view with the counts
--
-- Conflicts are last-write-wins on `updated_at`, decided in the database by
-- ignore_stale_update(), so an old offline write can never overwrite a newer one.
-- The client sends its own `updated_at`; these tables intentionally do NOT use the
-- shared update_updated_at_column() trigger, which would replace it with now().
-- Safe to run more than once.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Shared guard: skip an UPDATE that is older than the row it would replace
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ignore_stale_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NEW.updated_at < OLD.updated_at THEN
    RETURN NULL; -- a newer write already landed: skip this one, no error
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ignore_stale_update() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- custom_quotes
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.custom_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  text text NOT NULL CHECK (char_length(btrim(text)) BETWEEN 1 AND 280),
  author text NOT NULL DEFAULT '' CHECK (char_length(author) <= 60),
  source text CHECK (source IS NULL OR char_length(source) <= 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.custom_quotes TO authenticated;
GRANT ALL ON public.custom_quotes TO service_role;
ALTER TABLE public.custom_quotes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "owner_select" ON public.custom_quotes;
DROP POLICY IF EXISTS "owner_insert" ON public.custom_quotes;
DROP POLICY IF EXISTS "owner_update" ON public.custom_quotes;
DROP POLICY IF EXISTS "owner_delete" ON public.custom_quotes;
CREATE POLICY "owner_select" ON public.custom_quotes FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "owner_insert" ON public.custom_quotes FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "owner_update" ON public.custom_quotes FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "owner_delete" ON public.custom_quotes FOR DELETE TO authenticated USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_custom_quotes_user ON public.custom_quotes(user_id, created_at);

DROP TRIGGER IF EXISTS ignore_stale_update ON public.custom_quotes;
CREATE TRIGGER ignore_stale_update BEFORE UPDATE ON public.custom_quotes
  FOR EACH ROW EXECUTE FUNCTION public.ignore_stale_update();

-- The 20-quote limit also lives in the database, so no client can bypass it.
CREATE OR REPLACE FUNCTION public.enforce_custom_quote_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  -- A re-sent create for a quote that already exists is an update, not a new quote
  IF EXISTS (SELECT 1 FROM public.custom_quotes WHERE id = NEW.id) THEN
    RETURN NEW;
  END IF;
  IF (SELECT count(*) FROM public.custom_quotes WHERE user_id = NEW.user_id) >= 20 THEN
    RAISE EXCEPTION 'custom quote limit reached (20 per user)' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.enforce_custom_quote_limit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_custom_quote_limit ON public.custom_quotes;
CREATE TRIGGER enforce_custom_quote_limit BEFORE INSERT ON public.custom_quotes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_custom_quote_limit();

-- ---------------------------------------------------------------------
-- quote_flags
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.quote_flags (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  quote_id text NOT NULL CHECK (char_length(quote_id) BETWEEN 1 AND 64),
  is_favorite boolean NOT NULL DEFAULT false,
  is_hidden boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, quote_id)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.quote_flags TO authenticated;
GRANT ALL ON public.quote_flags TO service_role;
ALTER TABLE public.quote_flags ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "owner_select" ON public.quote_flags;
DROP POLICY IF EXISTS "owner_insert" ON public.quote_flags;
DROP POLICY IF EXISTS "owner_update" ON public.quote_flags;
DROP POLICY IF EXISTS "owner_delete" ON public.quote_flags;
CREATE POLICY "owner_select" ON public.quote_flags FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "owner_insert" ON public.quote_flags FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "owner_update" ON public.quote_flags FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "owner_delete" ON public.quote_flags FOR DELETE TO authenticated USING (auth.uid() = user_id);

DROP TRIGGER IF EXISTS ignore_stale_update ON public.quote_flags;
CREATE TRIGGER ignore_stale_update BEFORE UPDATE ON public.quote_flags
  FOR EACH ROW EXECUTE FUNCTION public.ignore_stale_update();

-- ---------------------------------------------------------------------
-- quote_settings
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.quote_settings (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  -- quote pinned on the card: a built-in id ('q001') or a custom quote's uuid
  pinned_id text CHECK (pinned_id IS NULL OR char_length(pinned_id) BETWEEN 1 AND 64),
  only_custom boolean NOT NULL DEFAULT false,
  text_direction text NOT NULL DEFAULT 'auto' CHECK (text_direction IN ('auto', 'ltr', 'rtl')),
  show_source_on_card boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.quote_settings TO authenticated;
GRANT ALL ON public.quote_settings TO service_role;
ALTER TABLE public.quote_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "owner_select" ON public.quote_settings;
DROP POLICY IF EXISTS "owner_insert" ON public.quote_settings;
DROP POLICY IF EXISTS "owner_update" ON public.quote_settings;
DROP POLICY IF EXISTS "owner_delete" ON public.quote_settings;
CREATE POLICY "owner_select" ON public.quote_settings FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "owner_insert" ON public.quote_settings FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "owner_update" ON public.quote_settings FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "owner_delete" ON public.quote_settings FOR DELETE TO authenticated USING (auth.uid() = user_id);

DROP TRIGGER IF EXISTS ignore_stale_update ON public.quote_settings;
CREATE TRIGGER ignore_stale_update BEFORE UPDATE ON public.quote_settings
  FOR EACH ROW EXECUTE FUNCTION public.ignore_stale_update();

-- ---------------------------------------------------------------------
-- Deleting a custom quote also drops its flags and un-pins it, even when the
-- delete comes from another device or the dashboard.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_deleted_custom_quote()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.quote_flags
  WHERE user_id = OLD.user_id AND quote_id = OLD.id::text;

  UPDATE public.quote_settings
  SET pinned_id = NULL,
      updated_at = GREATEST(now(), updated_at) -- never older than the row, so it is not skipped
  WHERE user_id = OLD.user_id AND pinned_id = OLD.id::text;

  RETURN OLD;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.cleanup_deleted_custom_quote() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS cleanup_deleted_custom_quote ON public.custom_quotes;
CREATE TRIGGER cleanup_deleted_custom_quote AFTER DELETE ON public.custom_quotes
  FOR EACH ROW EXECUTE FUNCTION public.cleanup_deleted_custom_quote();

-- ---------------------------------------------------------------------
-- quote_stats: counts per user. security_invoker = the caller's RLS applies,
-- so each user only ever sees their own row.
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW public.quote_stats
WITH (security_invoker = true) AS
SELECT
  u.user_id,
  (SELECT count(*) FROM public.custom_quotes c WHERE c.user_id = u.user_id) AS custom_count,
  (SELECT count(*) FROM public.quote_flags f WHERE f.user_id = u.user_id AND f.is_favorite) AS favorites_count,
  (SELECT count(*) FROM public.quote_flags f WHERE f.user_id = u.user_id AND f.is_hidden) AS hidden_count
FROM (
  SELECT user_id FROM public.custom_quotes
  UNION SELECT user_id FROM public.quote_flags
  UNION SELECT user_id FROM public.quote_settings
) u;

GRANT SELECT ON public.quote_stats TO authenticated;
GRANT ALL ON public.quote_stats TO service_role;

-- ---------------------------------------------------------------------
-- Realtime (cross-device updates). FULL replica identity makes DELETE events
-- carry user_id, so the per-user filter also matches deletions.
-- ---------------------------------------------------------------------
ALTER TABLE public.custom_quotes REPLICA IDENTITY FULL;
ALTER TABLE public.quote_flags REPLICA IDENTITY FULL;
ALTER TABLE public.quote_settings REPLICA IDENTITY FULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['custom_quotes', 'quote_flags', 'quote_settings']
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
