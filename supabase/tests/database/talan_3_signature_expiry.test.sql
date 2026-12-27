-- Signatures end on the form's last day, and each person is asked once (migration 336). Run with: supabase test db
-- People: 1 captain, 2 and 3 players, 4 another team's captain.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a3360000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p336-' || g || '@test.local' FROM generate_series(1, 4) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, timezone) VALUES
  ('a336aaaa-0000-0000-0000-000000000000', 'Rugby', 'club_sports', 'A336ONE1', 'a336-one', 'America/Los_Angeles'), ('a336bbbb-0000-0000-0000-000000000000', 'Rowing', 'club_sports', 'A336TWO2', 'a336-two', 'America/Chicago');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a336aaaa-0000-0000-0000-000000000000', 'a3360000-0000-0000-0000-000000000001', 'captain', 'active'),
  ('a336aaaa-0000-0000-0000-000000000000', 'a3360000-0000-0000-0000-000000000002', 'player', 'active'),
  ('a336aaaa-0000-0000-0000-000000000000', 'a3360000-0000-0000-0000-000000000003', 'player', 'active'),
  ('a336bbbb-0000-0000-0000-000000000000', 'a3360000-0000-0000-0000-000000000004', 'captain', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email, forms_completed)
SELECT ('a3361000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'a336aaaa-0000-0000-0000-000000000000', ('a3360000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'Person ' || n, 'm' || n || '@p336.test', 1 FROM generate_series(1, 3) n;
-- Ends 30 days from now, so signing today counts.
INSERT INTO forms (id, org_id, title, type, fields, signatures_valid_until) VALUES
  ('a3362000-0000-0000-0000-000000000001', 'a336aaaa-0000-0000-0000-000000000000', 'Liability', 'liability', '[]', current_date + 30),
  ('a3362000-0000-0000-0000-000000000002', 'a336aaaa-0000-0000-0000-000000000000', 'Pledge', 'general', '[]', NULL);

CREATE FUNCTION pg_temp.act(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int; v text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3360000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE p_sql; GET DIAGNOSTICS v_rows = ROW_COUNT; v := v_rows::text; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END;
$$;
-- As the app does it: the answer, then the waiver.
CREATE FUNCTION pg_temp.signs(n int) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.act(n, format('INSERT INTO form_responses (form_id, member_id, responses, signature, submitted_at) VALUES (''a3362000-0000-0000-0000-000000000001'', ''a3361000-0000-0000-0000-00000000000%s'', ''{}'', ''data:image/png;base64,x'', clock_timestamp())', n))
    || pg_temp.act(n, format('INSERT INTO sports_waivers (org_id, member_id, waiver_type, status, signed_at, document_url) VALUES (''a336aaaa-0000-0000-0000-000000000000'', ''a3361000-0000-0000-0000-00000000000%s'', ''liability'', ''completed'', now(), ''/forms/a3362000-0000-0000-0000-000000000001/fill'')
      ON CONFLICT (org_id, member_id, waiver_type) DO UPDATE SET status = excluded.status, signed_at = excluded.signed_at, document_url = excluded.document_url', n));
$$;
CREATE FUNCTION pg_temp.state(n int) RETURNS text LANGUAGE sql AS $$
  SELECT w.status || ' ' || coalesce(((w.expires_at AT TIME ZONE 'UTC')::date - current_date)::text, 'no end') || ' done ' || p.forms_completed
  FROM public.sports_waivers w JOIN public.member_profiles p ON p.id = w.member_id WHERE p.id = ('a3361000-0000-0000-0000-00000000000' || n)::uuid AND w.waiver_type = 'liability';
$$;
CREATE FUNCTION pg_temp.run(p_days int) RETURNS integer LANGUAGE sql AS $$ SELECT public.expire_signatures('a336aaaa-0000-0000-0000-000000000000', current_date + p_days) $$;

SELECT is(pg_temp.signs(2), '11', 'a player signs the form');
SELECT is(pg_temp.state(2), 'completed 30 done 1', 'and the waiver ends when the form says');
SELECT is(pg_temp.act(1, 'UPDATE forms SET signatures_valid_until = current_date + 40 WHERE type = ''liability'''), '1', 'the captain moves the last day');
SELECT is(pg_temp.state(2), 'completed 40 done 1', 'and signed waivers move with it');
SELECT is(pg_temp.act(2, 'UPDATE sports_waivers SET expires_at = NULL WHERE waiver_type = ''liability'''), '1', 'a player''s own change');
SELECT is(pg_temp.state(2), 'completed 40 done 1', 'moves nothing');
INSERT INTO sports_waivers (org_id, member_id, waiver_type, status, signed_at, expires_at, source, recorded_by_name) VALUES
  ('a336aaaa-0000-0000-0000-000000000000', 'a3361000-0000-0000-0000-000000000003', 'medical', 'completed', now(), current_date + 10, 'paper', 'Cap');

SELECT is(pg_temp.run(10), 0, 'on the last day nothing ends');
SELECT is(pg_temp.run(11), 1, 'the day after, the paper copy does');
SELECT is((SELECT title || ' ' || coalesce(form_id::text, 'no form') FROM signature_renewals), 'Medical no form', 'and the player is to be asked for that waiver');
SELECT is(pg_temp.run(40), 0, 'the form''s last day');
SELECT is(pg_temp.run(41), 1, 'and the day after');
SELECT is(pg_temp.state(2), 'expired 40 done 0', 'the waiver is expired and the form is to do again');
SELECT is((SELECT count(*) FROM form_responses WHERE superseded_at IS NOT NULL), 1::bigint, 'the answer is kept, but no longer counts');
SELECT is(pg_temp.run(42) + pg_temp.run(60), 0, 'nobody is asked twice');
SELECT is((SELECT count(*) FROM signature_renewals WHERE member_id = 'a3361000-0000-0000-0000-000000000002' AND form_id = 'a3362000-0000-0000-0000-000000000001'), 1::bigint, 'one request for the form, not another for its waiver');

SELECT is(pg_temp.act(2, 'UPDATE sports_waivers SET status = ''completed'', signed_at = now() WHERE waiver_type = ''liability'''), '42501', 'a player can''t bring an expired waiver back without signing');
UPDATE sports_waivers SET signed_at = now() - interval '1 year' WHERE waiver_type = 'liability';
SELECT is(pg_temp.signs(2), '11', 'they sign again');
SELECT is(pg_temp.state(2), 'completed 40 done 0', 'and it counts again');
-- Signed after the last day, before an officer has set the next one.
UPDATE forms SET signatures_valid_until = current_date - 5 WHERE type = 'liability';
UPDATE sports_waivers SET status = 'expired', signed_at = now() - interval '1 year' WHERE waiver_type = 'liability';
UPDATE form_responses SET superseded_at = now();
SELECT is(pg_temp.signs(2), '11', 'signing after the last day');
SELECT is(split_part(pg_temp.state(2), ' done', 1), 'completed no end', 'counts, with no end date yet');
SELECT is(pg_temp.run(1), 0, 'and isn''t ended by the old one');

-- ── 9 pm on the last day, in Chicago ─────────────────────────
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES ('a3361000-0000-0000-0000-000000000004', 'a336bbbb-0000-0000-0000-000000000000', 'a3360000-0000-0000-0000-000000000004', 'Chicago', 'c@p336.test');
CREATE TEMP TABLE last_day AS SELECT (now() AT TIME ZONE 'America/Chicago')::date - 1 AS d;
GRANT SELECT ON last_day TO authenticated;
INSERT INTO forms (id, org_id, title, type, fields, signatures_valid_until) SELECT 'a3362000-0000-0000-0000-000000000003', 'a336bbbb-0000-0000-0000-000000000000', 'Travel', 'travel_authorization', '[]', d FROM last_day;
SELECT is(pg_temp.act(4, 'INSERT INTO form_responses (form_id, member_id, responses, signature, submitted_at) SELECT ''a3362000-0000-0000-0000-000000000003'', ''a3361000-0000-0000-0000-000000000004'', ''{}'', ''data:image/png;base64,x'', (d + time ''21:00'') AT TIME ZONE ''America/Chicago'' FROM last_day')
  || pg_temp.act(4, 'INSERT INTO sports_waivers (org_id, member_id, waiver_type, status, signed_at, document_url) VALUES (''a336bbbb-0000-0000-0000-000000000000'', ''a3361000-0000-0000-0000-000000000004'', ''travel_authorization'', ''completed'', now(), ''/forms/a3362000-0000-0000-0000-000000000003/fill'')'), '11', 'signed at 9 pm on the last day');
SELECT is((SELECT (w.expires_at AT TIME ZONE 'UTC')::date FROM sports_waivers w WHERE w.waiver_type = 'travel_authorization'), (SELECT d FROM last_day), 'it ends that day, though it was already the next day in UTC');
SELECT is(has_signed_travel_authorization('a336bbbb-0000-0000-0000-000000000000', 'a3361000-0000-0000-0000-000000000004', d + 5), false, 'and doesn''t cover a later trip, before the job has run') FROM last_day;
SELECT is((SELECT status::text FROM sports_waivers WHERE waiver_type = 'travel_authorization'), 'completed', 'which it hasn''t');
SELECT is(pg_temp.act(4, 'UPDATE forms SET signatures_valid_until = current_date + 90 WHERE id = ''a3362000-0000-0000-0000-000000000003'''), '1', 'moving the form''s last day later');
SELECT is((SELECT (w.expires_at AT TIME ZONE 'UTC')::date FROM sports_waivers w WHERE w.waiver_type = 'travel_authorization'), (SELECT d FROM last_day), 'doesn''t bring back one that ended');
SELECT is(expire_signatures('a336bbbb-0000-0000-0000-000000000000', d + 1), 1, 'then the job asks them to sign again, once') FROM last_day;

SELECT ok(pg_temp.act(n, 'SELECT expire_signatures(''a336aaaa-0000-0000-0000-000000000000'', current_date + 99)') = '42501' AND pg_temp.act(n, 'SELECT 1 FROM signature_renewals') = '42501', 'only the server ends signatures and reads who to ask: not person ' || n) FROM unnest(ARRAY[0, 1, 2, 4]) AS n;

SELECT * FROM finish();
ROLLBACK;
