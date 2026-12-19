-- =====================================================================
-- Schema hardening.
--
--   1. Length and range CHECK constraints (added NOT VALID: they apply to every
--      new write, existing rows are not scanned and can never block the migration)
--   2. Ownership check for cross-table references (pomodoro_sessions.task_id)
--   3. Notification retention cap per user
--   4. Statistics triggers made symmetric (session delete, task un-complete)
--   5. Per-user advisory lock for the custom quote limit (closes a race)
--
-- Every statement is safe to run more than once.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. CHECK constraints
-- Bounds are intentionally wider than the client limits (title 300, description
-- 2000) so the server only rejects clearly abusive payloads.
-- ---------------------------------------------------------------------
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      ('tasks',             'tasks_title_length',        'char_length(title) BETWEEN 1 AND 500'),
      ('tasks',             'tasks_description_length',  'description IS NULL OR char_length(description) <= 5000'),
      ('tasks',             'tasks_notes_length',        'notes IS NULL OR char_length(notes) <= 10000'),
      ('tasks',             'tasks_category_length',     'category IS NULL OR char_length(category) <= 100'),
      ('tasks',             'tasks_pomodoro_counts',     'COALESCE(estimated_pomodoros, 0) BETWEEN 0 AND 1000 AND COALESCE(completed_pomodoros, 0) BETWEEN 0 AND 100000'),
      ('pomodoro_sessions', 'sessions_duration_range',   'duration_seconds BETWEEN 0 AND 172800'),
      ('pomodoro_sessions', 'sessions_notes_length',     'notes IS NULL OR char_length(notes) <= 5000'),
      ('notifications',     'notifications_title_length','char_length(title) BETWEEN 1 AND 300'),
      ('notifications',     'notifications_message_length','message IS NULL OR char_length(message) <= 2000'),
      ('user_settings',     'settings_duration_range',   'pomodoro_duration_minutes BETWEEN 1 AND 1440 AND short_break_duration_minutes BETWEEN 1 AND 1440 AND long_break_duration_minutes BETWEEN 1 AND 1440')
    ) AS v(tbl, cname, expr)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = c.cname AND conrelid = format('public.%I', c.tbl)::regclass
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%s) NOT VALID', c.tbl, c.cname, c.expr);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- 2. A session may only reference a task owned by the same user.
-- SECURITY INVOKER: row level security hides other users' tasks, so a foreign
-- task id is indistinguishable from a missing one and is rejected.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_session_task_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NEW.task_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.tasks t WHERE t.id = NEW.task_id AND t.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'task % does not belong to the session owner', NEW.task_id USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.enforce_session_task_owner() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_session_task_owner ON public.pomodoro_sessions;
CREATE TRIGGER enforce_session_task_owner
  BEFORE INSERT OR UPDATE OF task_id ON public.pomodoro_sessions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_session_task_owner();

-- ---------------------------------------------------------------------
-- 3. Keep at most 500 notifications per user (newest win).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prune_notifications()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.notifications
  WHERE user_id = NEW.user_id
    AND id IN (
      SELECT id FROM public.notifications
      WHERE user_id = NEW.user_id
      ORDER BY created_at DESC, id DESC
      OFFSET 500
    );
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.prune_notifications() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS prune_notifications ON public.notifications;
CREATE TRIGGER prune_notifications
  AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.prune_notifications();

-- ---------------------------------------------------------------------
-- 4a. Deleting a session reverses what inserting it added to the statistics.
-- Mirrors apply_pomodoro_stats (same date rule, same deltas, negated) and never
-- lets a counter go below zero.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.revert_pomodoro_stats()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d date;
  focus_delta int := 0;
  break_delta int := 0;
  completed_delta int := 0;
  interrupted_delta int := 0;
BEGIN
  IF OLD.session_type = 'focus' THEN
    IF OLD.completed THEN
      focus_delta := GREATEST(0, round(OLD.duration_seconds / 60.0)::int);
      completed_delta := 1;
    ELSIF OLD.interrupted THEN
      interrupted_delta := 1;
    END IF;
  ELSIF OLD.completed THEN
    break_delta := GREATEST(0, round(OLD.duration_seconds / 60.0)::int);
  END IF;

  d := COALESCE(OLD.local_date, (OLD.started_at AT TIME ZONE 'UTC')::date);

  UPDATE public.daily_statistics SET
    focus_minutes        = GREATEST(0, focus_minutes        - focus_delta),
    break_minutes        = GREATEST(0, break_minutes        - break_delta),
    completed_sessions   = GREATEST(0, completed_sessions   - completed_delta),
    interrupted_sessions = GREATEST(0, interrupted_sessions - interrupted_delta),
    updated_at = now()
  WHERE user_id = OLD.user_id AND date = d;

  UPDATE public.weekly_statistics SET
    focus_minutes      = GREATEST(0, focus_minutes      - focus_delta),
    completed_sessions = GREATEST(0, completed_sessions - completed_delta),
    updated_at = now()
  WHERE user_id = OLD.user_id
    AND year = extract(isoyear from d)::int AND week = extract(week from d)::int;

  UPDATE public.monthly_statistics SET
    focus_minutes      = GREATEST(0, focus_minutes      - focus_delta),
    completed_sessions = GREATEST(0, completed_sessions - completed_delta),
    updated_at = now()
  WHERE user_id = OLD.user_id
    AND year = extract(year from d)::int AND month = extract(month from d)::int;

  RETURN OLD;
END; $$;

REVOKE EXECUTE ON FUNCTION public.revert_pomodoro_stats() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_revert_pomodoro_stats ON public.pomodoro_sessions;
CREATE TRIGGER trg_revert_pomodoro_stats
  AFTER DELETE ON public.pomodoro_sessions
  FOR EACH ROW EXECUTE FUNCTION public.revert_pomodoro_stats();

-- ---------------------------------------------------------------------
-- 4b. Moving a task out of "completed" reverses its completed_tasks count.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.revert_task_completed_stats()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d date;
BEGIN
  IF OLD.status = 'completed' AND NEW.status IS DISTINCT FROM 'completed' THEN
    d := COALESCE(OLD.completed_at, OLD.updated_at)::date;

    UPDATE public.daily_statistics
      SET completed_tasks = GREATEST(0, completed_tasks - 1), updated_at = now()
      WHERE user_id = OLD.user_id AND date = d;
    UPDATE public.weekly_statistics
      SET completed_tasks = GREATEST(0, completed_tasks - 1), updated_at = now()
      WHERE user_id = OLD.user_id
        AND year = extract(isoyear from d)::int AND week = extract(week from d)::int;
    UPDATE public.monthly_statistics
      SET completed_tasks = GREATEST(0, completed_tasks - 1), updated_at = now()
      WHERE user_id = OLD.user_id
        AND year = extract(year from d)::int AND month = extract(month from d)::int;
  END IF;
  RETURN NEW;
END; $$;

REVOKE EXECUTE ON FUNCTION public.revert_task_completed_stats() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_revert_task_completed_stats ON public.tasks;
CREATE TRIGGER trg_revert_task_completed_stats
  AFTER UPDATE OF status ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.revert_task_completed_stats();

-- ---------------------------------------------------------------------
-- 5. The custom quote limit counted rows without a lock, so two concurrent
-- inserts could both see 19 and both succeed. A transaction scoped advisory lock
-- per user serialises the check.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_custom_quote_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('custom_quotes:' || NEW.user_id::text, 0));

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

NOTIFY pgrst, 'reload schema';
