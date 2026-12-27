-- Who is shown to whom (migration 315). Person 1 is a man interested in women,
-- 21. The others differ from a good match (2) in one thing each.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('c3120000-0000-0000-0000-00000000000' || g)::uuid, 'gm312-' || g || '@test.local' FROM generate_series(1, 8) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, campus, settings)
SELECT ('c312aaaa-0000-0000-0000-00000000000' || g)::uuid, 'Chapter ' || g, 'fraternity', 'C312000' || g, 'c312-' || g,
  CASE g WHEN 3 THEN 'Elsewhere' WHEN 4 THEN NULL WHEN 2 THEN ' sample u ' ELSE 'Sample U' END, '{"platform_modules":{"greekmatch":true}}'
FROM generate_series(1, 4) g;
-- n, chapter, gender, interested in, age, same chapter allowed
CREATE TEMP TABLE people (n int, chapter int, gender text, wants text[], years int, same_ok boolean);
INSERT INTO people VALUES
  (1, 1, 'man', '{women}', 21, true),
  (2, 2, 'woman', '{men}', 21, false),
  (3, 3, 'woman', '{men}', 21, false),   -- another campus
  (4, 4, 'woman', '{men}', 21, false),   -- campus not set
  (5, 2, 'woman', '{women}', 21, false), -- not interested in men
  (6, 2, 'man', '{men}', 21, false),     -- not who 1 is looking for
  (7, 2, 'woman', '{everyone}', 29, false), -- outside 1's ages
  (8, 1, 'woman', '{men}', 21, false);   -- same chapter, and will not
INSERT INTO org_members (org_id, user_id, role, status)
SELECT ('c312aaaa-0000-0000-0000-00000000000' || chapter)::uuid, ('c3120000-0000-0000-0000-00000000000' || n)::uuid, 'general_member', 'active' FROM people;
INSERT INTO greekmatch_birthdates (user_id, birth_date)
SELECT ('c3120000-0000-0000-0000-00000000000' || n)::uuid, current_date - make_interval(years => years) FROM people;
INSERT INTO greekmatch_profiles (user_id, org_id, display_name, gender, interested_in, max_age, same_org_ok)
SELECT ('c3120000-0000-0000-0000-00000000000' || n)::uuid, ('c312aaaa-0000-0000-0000-00000000000' || chapter)::uuid,
  'P' || n, gender, wants, 25, same_ok FROM people;

CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'c3120000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.shown() RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(display_name, ',' ORDER BY display_name), '') FROM public.greekmatch_cards();
$$;
CREATE FUNCTION pg_temp.like_person(n int) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.greekmatch_interactions (actor_id, target_id, action)
  VALUES (auth.uid(), ('c3120000-0000-0000-0000-00000000000' || n)::uuid, 'like');
$$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT is(pg_temp.shown(), 'P2', 'only the person who fits both ways is shown');
SELECT throws_ok($$SELECT pg_temp.like_person(5)$$, '42501', NULL, 'someone who does not fit cannot be liked');
SELECT throws_ok($$SELECT pg_temp.like_person(8)$$, '42501', NULL, 'nor a chapter mate who has not allowed it');
DO $$ BEGIN PERFORM pg_temp.sign_in(8); END $$;
SELECT is(pg_temp.shown(), '', 'and the choice works the other way round');

RESET ROLE;
UPDATE greekmatch_profiles SET same_org_ok = true WHERE display_name = 'P8';
INSERT INTO greekmatch_matches (user_a_id, user_b_id) VALUES ('c3120000-0000-0000-0000-000000000001', 'c3120000-0000-0000-0000-000000000006');
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT is(pg_temp.shown(), 'P2,P8', 'chapter mates appear once both allow it');
SELECT lives_ok($$INSERT INTO greekmatch_messages (match_id, sender_id, body) SELECT id, auth.uid(), 'hi' FROM greekmatch_matches$$,
  'an existing match is not cut off by the choices');

-- Cards by id: a match, whatever the choices now say, and nobody else.
CREATE FUNCTION pg_temp.by_id(n int) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.greekmatch_cards(ARRAY[('c3120000-0000-0000-0000-00000000000' || n)::uuid]);
$$;
SELECT is(pg_temp.by_id(6), 1::bigint, 'a match outside your choices is still shown');
SELECT is(pg_temp.by_id(5), 0::bigint, 'someone who does not fit, and is no match, is not');
SELECT is(pg_temp.by_id(3), 0::bigint, 'nor someone on another campus');
SELECT is(pg_temp.by_id(2), 0::bigint, 'nor someone who fits but is no match yet');
RESET ROLE;
INSERT INTO greekmatch_matches (user_a_id, user_b_id) VALUES ('c3120000-0000-0000-0000-000000000001', 'c3120000-0000-0000-0000-000000000003');
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.by_id(3), 1::bigint, 'a match on another campus is shown by id');
SELECT is(pg_temp.shown(), 'P2,P8', 'and still not offered to browse');

SELECT * FROM finish();
ROLLBACK;
