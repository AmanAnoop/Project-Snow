-- Who may write in seven shared tables (migration 231). Run with: supabase test db
-- People: 1 secretary, 2 coach, 3 advisor, 4 member, 5 another member, 6 suspended
-- secretary, 7 suspended member, 8 house manager seat, 9 another chapter's owner,
-- 10 vice president.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a2310000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p231-' || g || '@test.local' FROM generate_series(1, 10) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a231aaaa-0000-0000-0000-000000000000', 'Seven tables', 'fraternity', 'A231ONE1', 'a231-one'),
  ('a231bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A231TWO2', 'a231-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 9 THEN 'a231bbbb-0000-0000-0000-000000000000' ELSE 'a231aaaa-0000-0000-0000-000000000000' END::uuid,
       ('a2310000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'secretary', 'active'), (2, 'coach', 'active'), (3, 'advisor', 'active'), (4, 'general_member', 'active'),
  (5, 'general_member', 'active'), (6, 'secretary', 'suspended'), (7, 'general_member', 'suspended'), (8, 'general_member', 'active'),
  (9, 'owner', 'active'), (10, 'vice_president', 'active')) AS p(n, role, status);
INSERT INTO member_profiles (id, org_id, user_id, full_name, email)
SELECT ('a2312000-0000-0000-0000-' || right(user_id::text, 12))::uuid, org_id, user_id, 'Person', right(user_id::text, 12) || '@p231.test'
FROM org_members WHERE org_id IN ('a231aaaa-0000-0000-0000-000000000000', 'a231bbbb-0000-0000-0000-000000000000');
INSERT INTO org_positions (id, org_id, key, title) VALUES
  ('a2313000-0000-0000-0000-000000000001', 'a231aaaa-0000-0000-0000-000000000000', 'p231_house', 'Test house seat');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES
  ('a231aaaa-0000-0000-0000-000000000000', 'a2313000-0000-0000-0000-000000000001', 'a2310000-0000-0000-0000-000000000008');

-- One row in each table to change, remove and read.
INSERT INTO transition_binders (org_id, role, lessons_learned) VALUES ('a231aaaa-0000-0000-0000-000000000000', 'treasurer', 'kept');
INSERT INTO governance_meetings (org_id, title, minutes) VALUES ('a231aaaa-0000-0000-0000-000000000000', 'Chapter', 'kept');
INSERT INTO coaching_notes (org_id, note_type, content) VALUES ('a231aaaa-0000-0000-0000-000000000000', 'practice', 'kept');
INSERT INTO tournament_brackets (org_id, title, status) VALUES ('a231aaaa-0000-0000-0000-000000000000', 'Cup', 'kept');
INSERT INTO sports_game_results (org_id, opponent, notes) VALUES ('a231aaaa-0000-0000-0000-000000000000', 'Rivals', 'kept');
INSERT INTO interchapter_availability (org_id, user_id, notes) VALUES
  ('a231aaaa-0000-0000-0000-000000000000', 'a2310000-0000-0000-0000-000000000005', 'kept');

-- Does s as person n (null is signed out): 'yes' if a row was written, 'no' if refused.
CREATE FUNCTION pg_temp.can(n int, s text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n IS NULL THEN '{"role":"anon"}' ELSE json_build_object(
    'sub', 'a2310000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  BEGIN
    EXECUTE replace(s, '$org', '''a231aaaa-0000-0000-0000-000000000000''');
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    -- Put everything back, so each person starts from the same rows.
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = CASE WHEN v_rows > 0 THEN 'yes' ELSE 'no' END;
  EXCEPTION
    WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM;
    WHEN insufficient_privilege THEN RETURN 'no';
  END;
END;
$$;

CREATE TEMP TABLE rules (tbl text, ins text, col text, who_add int[], who_change int[]);
INSERT INTO rules VALUES
  ('transition_binders', 'INSERT INTO transition_binders (org_id, role) VALUES ($org, ''secretary'')', 'lessons_learned', '{1,2,3,8,10}', '{1,2,3,10}'),
  ('governance_meetings', 'INSERT INTO governance_meetings (org_id, title) VALUES ($org, ''New'')', 'minutes', '{1,3,10}', '{1,3,10}'),
  ('coaching_notes', 'INSERT INTO coaching_notes (org_id, note_type, content) VALUES ($org, ''game'', ''New'')', 'content', '{1,2,10}', '{1,2,10}'),
  ('tournament_brackets', 'INSERT INTO tournament_brackets (org_id, title) VALUES ($org, ''New'')', 'status', '{1,2,10}', '{1,2,10}'),
  ('sports_game_results', 'INSERT INTO sports_game_results (org_id, opponent) VALUES ($org, ''New'')', 'notes', '{1,2,10}', '{1,2,10}'),
  ('interchapter_availability', 'INSERT INTO interchapter_availability (org_id, user_id) VALUES ($org, ''a2310000-0000-0000-0000-000000000004'')', 'notes', '{1,2,3,4,10}', '{1,2,3,5,10}');
GRANT SELECT ON rules TO authenticated, anon;

SET LOCAL ROLE authenticated;
SELECT is(pg_temp.can(n, ins), CASE WHEN n = ANY (who_add) THEN 'yes' ELSE 'no' END, format('%s: person %s adds', tbl, n))
FROM rules, generate_series(1, 10) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('UPDATE %I SET %I = ''changed'' WHERE org_id = $org', tbl, col)),
  CASE WHEN n = ANY (who_change) THEN 'yes' ELSE 'no' END, format('%s: person %s changes', tbl, n))
FROM rules, generate_series(1, 10) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('DELETE FROM %I WHERE org_id = $org', tbl)),
  CASE WHEN n = ANY (who_change) THEN 'yes' ELSE 'no' END, format('%s: person %s removes', tbl, n))
FROM rules, generate_series(1, 10) n ORDER BY tbl, n;
-- Reading stays open to the whole chapter and nobody else.
SELECT is(pg_temp.can(n, format('SELECT 1 FROM %I WHERE org_id = $org', tbl)), CASE WHEN n = 9 THEN 'no' ELSE 'yes' END, format('%s: person %s reads', tbl, n))
FROM rules, generate_series(1, 10) n ORDER BY tbl, n;
SET LOCAL ROLE anon;
SELECT is(pg_temp.can(NULL, ins), 'no', tbl || ': a signed-out person cannot add') FROM rules;
SELECT is(pg_temp.can(NULL, format('SELECT 1 FROM %I WHERE org_id = $org', tbl)), 'no', tbl || ': or read') FROM rules;
RESET ROLE;

-- ── Club service hours ───────────────────────────────────────
CREATE FUNCTION pg_temp.act_as(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'a2310000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
$$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as(4);
SELECT lives_ok($$INSERT INTO club_service_hours (id, org_id, member_id, hours, activity, verified) VALUES
  ('a2318000-0000-0000-0000-000000000004', 'a231aaaa-0000-0000-0000-000000000000', 'a2312000-0000-0000-0000-000000000004', 3, 'Park', true)$$, 'a member logs their own hours');
SELECT is((SELECT verified FROM club_service_hours WHERE id = 'a2318000-0000-0000-0000-000000000004'), false, 'which wait for approval, whatever was sent');
SELECT lives_ok($$INSERT INTO club_service_hours (id, org_id, hours, activity) VALUES
  ('a2318000-0000-0000-0000-000000000014', 'a231aaaa-0000-0000-0000-000000000000', 1, 'No name')$$, 'hours with no name are theirs');
SELECT is((SELECT member_id FROM club_service_hours WHERE id = 'a2318000-0000-0000-0000-000000000014'), 'a2312000-0000-0000-0000-000000000004'::uuid, 'and saved under their name');
SELECT throws_ok($$INSERT INTO club_service_hours (org_id, member_id, hours, activity) VALUES
  ('a231aaaa-0000-0000-0000-000000000000', 'a2312000-0000-0000-0000-000000000005', 3, 'Park')$$, '42501', NULL, 'a member cannot log someone else''s');
SELECT lives_ok($$UPDATE club_service_hours SET hours = 4 WHERE id = 'a2318000-0000-0000-0000-000000000004'$$, 'they fix their own while it waits');
SELECT throws_ok($$UPDATE club_service_hours SET verified = true WHERE id = 'a2318000-0000-0000-0000-000000000004'$$, '42501', NULL, 'but cannot approve it');

SELECT pg_temp.act_as(5);
UPDATE club_service_hours SET hours = 90;
SELECT pg_temp.act_as(9);
UPDATE club_service_hours SET hours = 90;
SELECT is((SELECT count(*) FROM club_service_hours), 0::bigint, 'another chapter sees none');
SELECT pg_temp.act_as(6);
UPDATE club_service_hours SET verified = true;
SELECT throws_ok($$INSERT INTO club_service_hours (org_id, member_id, hours, activity) VALUES
  ('a231aaaa-0000-0000-0000-000000000000', 'a2312000-0000-0000-0000-000000000004', 3, 'Park')$$, '42501', NULL, 'a suspended secretary cannot log hours for a member');
SELECT pg_temp.act_as(7);
SELECT throws_ok($$INSERT INTO club_service_hours (org_id, member_id, hours, activity) VALUES
  ('a231aaaa-0000-0000-0000-000000000000', 'a2312000-0000-0000-0000-000000000007', 3, 'Park')$$, '42501', NULL, 'a suspended member cannot log hours');
RESET ROLE;
SELECT results_eq($$SELECT hours, verified FROM club_service_hours WHERE id = 'a2318000-0000-0000-0000-000000000004'$$, $$VALUES (4.00::numeric, false)$$, 'none of them changed the member''s hours');

SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as(1);
SELECT lives_ok($$UPDATE club_service_hours SET verified = true WHERE id = 'a2318000-0000-0000-0000-000000000004'$$, 'the secretary approves the member''s hours');
SELECT is((SELECT verified_by FROM club_service_hours WHERE id = 'a2318000-0000-0000-0000-000000000004'), 'a2310000-0000-0000-0000-000000000001'::uuid, 'and is recorded as the approver');
SELECT lives_ok($$INSERT INTO club_service_hours (id, org_id, member_id, hours, activity, verified) VALUES
  ('a2318000-0000-0000-0000-000000000001', 'a231aaaa-0000-0000-0000-000000000000', 'a2312000-0000-0000-0000-000000000001', 5, 'Shelter', true)$$, 'the secretary logs their own');
SELECT is((SELECT verified FROM club_service_hours WHERE id = 'a2318000-0000-0000-0000-000000000001'), false, 'which wait too');
SELECT throws_ok($$UPDATE club_service_hours SET verified = true WHERE id = 'a2318000-0000-0000-0000-000000000001'$$, '42501',
  'Another officer has to approve your own hours.', 'they cannot approve their own');
SELECT throws_ok($$UPDATE club_service_hours SET member_id = 'a2312000-0000-0000-0000-000000000001' WHERE id = 'a2318000-0000-0000-0000-000000000004'$$, '42501', NULL, 'or move approved hours to themselves');
SELECT pg_temp.act_as(4);
UPDATE club_service_hours SET hours = 90 WHERE id = 'a2318000-0000-0000-0000-000000000004';
DELETE FROM club_service_hours WHERE id = 'a2318000-0000-0000-0000-000000000004';
SELECT is((SELECT hours FROM club_service_hours WHERE id = 'a2318000-0000-0000-0000-000000000004'), 4.00::numeric, 'approved hours no longer change');
SELECT pg_temp.act_as(10);
SELECT lives_ok($$UPDATE club_service_hours SET verified = true WHERE id = 'a2318000-0000-0000-0000-000000000001'$$, 'the vice president approves the secretary''s');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT is((SELECT count(*) FROM club_service_hours), 0::bigint, 'a signed-out person sees none');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
