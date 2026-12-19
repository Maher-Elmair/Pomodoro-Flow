-- =====================================================================
-- Remove database objects the application never uses.
--
-- This migration is conservative on purpose:
--   * a table is dropped only when it is completely empty, otherwise a NOTICE is
--     raised and the table is left alone (nothing is ever destroyed with data in it)
--   * realtime publication entries are removed only for tables the client does not
--     subscribe to (it subscribes to tasks, notifications, user_settings,
--     daily_statistics, pomodoro_sessions, custom_quotes, quote_flags, quote_settings)
--   * storage policies are removed only for buckets that do not exist
--
-- weekly_statistics and monthly_statistics are kept: the statistics triggers
-- maintain them.
-- Safe to run more than once.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Empty, unused tables (the client stores categories as tasks.category text)
-- ---------------------------------------------------------------------
DO $$
DECLARE
  t text;
  has_rows boolean;
BEGIN
  -- Children first, so foreign keys never block a drop.
  FOREACH t IN ARRAY ARRAY['task_tag_relations', 'task_tags', 'sync_queue']
  LOOP
    IF to_regclass(format('public.%I', t)) IS NOT NULL THEN
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I)', t) INTO has_rows;
      IF has_rows THEN
        RAISE NOTICE 'table % contains rows, left in place', t;
      ELSE
        EXECUTE format('DROP TABLE public.%I', t);
      END IF;
    END IF;
  END LOOP;

  -- tasks.category_id references task_categories, so it is dropped only when no
  -- task uses it and the table itself is empty.
  IF to_regclass('public.task_categories') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.task_categories)
       OR EXISTS (SELECT 1 FROM public.tasks WHERE category_id IS NOT NULL) THEN
      RAISE NOTICE 'task_categories is in use, left in place';
    ELSE
      ALTER TABLE public.tasks DROP COLUMN IF EXISTS category_id;
      DROP TABLE public.task_categories;
    END IF;
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- Realtime: stop broadcasting tables nobody listens to
-- ---------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['profiles', 'pomodoro_cycles', 'weekly_statistics', 'monthly_statistics']
  LOOP
    IF EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', t);
    END IF;
    IF to_regclass(format('public.%I', t)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY DEFAULT', t);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- Storage policies for buckets that were never created
-- ---------------------------------------------------------------------
DO $$
DECLARE b text;
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN
    RETURN;
  END IF;
  FOREACH b IN ARRAY ARRAY['avatars', 'exports', 'backups']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = b) THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', b || '_owner_select');
      EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', b || '_owner_insert');
      EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', b || '_owner_update');
      EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', b || '_owner_delete');
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
