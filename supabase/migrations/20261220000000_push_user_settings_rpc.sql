-- =====================================================================
-- Atomic user settings writes.
--
-- The client used to read user_settings.extra, merge its changes locally and
-- upsert the whole blob back. Two devices doing that at the same time
-- overwrote each other (a lost update), for example a theme change on one
-- device erasing a running-timer snapshot written by another.
--
-- push_user_settings performs the same merge inside a single UPDATE statement.
-- Postgres locks the row for the duration of the statement and re-evaluates the
-- expressions against the latest committed version, so concurrent callers
-- are serialised instead of overwriting each other.
--
--   p_columns    typed columns to change; only keys that are present are touched
--   p_extra      top-level keys to merge into the extra jsonb (existing keys that
--                are not mentioned are preserved)
--   p_timer      the active timer snapshot (jsonb null clears it)
--   p_set_timer  true when p_timer should be applied at all
--
-- A timer snapshot with a lower rev than the stored one is ignored, which keeps
-- a command that was queued while a device was offline from overwriting a newer
-- command from another device.
--
-- SECURITY INVOKER: row level security still applies, and auth.uid() decides
-- which row is written. The function cannot touch another user's settings.
-- Safe to run more than once.
-- =====================================================================

CREATE OR REPLACE FUNCTION public.push_user_settings(
  p_columns jsonb DEFAULT '{}'::jsonb,
  p_extra jsonb DEFAULT '{}'::jsonb,
  p_timer jsonb DEFAULT NULL,
  p_set_timer boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  IF jsonb_typeof(p_columns) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_extra) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'p_columns and p_extra must be json objects' USING ERRCODE = '22023';
  END IF;

  -- A brand new account may not have a row yet.
  INSERT INTO public.user_settings (user_id)
  VALUES (v_uid)
  ON CONFLICT (user_id) DO NOTHING;

  UPDATE public.user_settings AS s
  SET
    theme = COALESCE(p_columns ->> 'theme', s.theme),
    notifications_enabled = COALESCE((p_columns ->> 'notifications_enabled')::boolean, s.notifications_enabled),
    sound_enabled = COALESCE((p_columns ->> 'sound_enabled')::boolean, s.sound_enabled),
    pomodoro_duration_minutes = COALESCE((p_columns ->> 'pomodoro_duration_minutes')::integer, s.pomodoro_duration_minutes),
    short_break_duration_minutes = COALESCE((p_columns ->> 'short_break_duration_minutes')::integer, s.short_break_duration_minutes),
    long_break_duration_minutes = COALESCE((p_columns ->> 'long_break_duration_minutes')::integer, s.long_break_duration_minutes),
    auto_start_breaks = COALESCE((p_columns ->> 'auto_start_breaks')::boolean, s.auto_start_breaks),
    auto_start_pomodoros = COALESCE((p_columns ->> 'auto_start_pomodoros')::boolean, s.auto_start_pomodoros),
    extra =
      (
        (COALESCE(s.extra, '{}'::jsonb) || p_extra)
        -- Playback state is device-local and must never be persisted.
        - 'activeSounds'
      )
      || CASE
           WHEN p_set_timer
                AND NOT (
                  p_timer IS NOT NULL
                  AND jsonb_typeof(p_timer) = 'object'
                  AND COALESCE((s.extra -> 'activeTimer' ->> 'rev')::numeric, 0)
                      > COALESCE((p_timer ->> 'rev')::numeric, 0)
                )
           THEN jsonb_build_object('activeTimer', COALESCE(p_timer, 'null'::jsonb))
           ELSE '{}'::jsonb
         END
  WHERE s.user_id = v_uid;
END;
$$;

REVOKE ALL ON FUNCTION public.push_user_settings(jsonb, jsonb, jsonb, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.push_user_settings(jsonb, jsonb, jsonb, boolean) FROM anon;
GRANT EXECUTE ON FUNCTION public.push_user_settings(jsonb, jsonb, jsonb, boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';
