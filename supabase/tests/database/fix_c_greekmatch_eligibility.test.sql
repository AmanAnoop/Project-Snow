-- Who may take part in GreekMatch (migration 308).
-- People: 1 and 2 members with birth dates, 3 no birth date, 4 will leave.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('c3040000-0000-0000-0000-00000000000' || g)::uuid, 'gm304-' || g || '@test.local' FROM generate_series(1, 4) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('c304aaaa-0000-0000-0000-000000000000', 'On', 'sorority', 'C304ONE1', 'c304-one', '{"platform_modules":{"greekmatch":true}}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT 'c304aaaa-0000-0000-0000-000000000000', ('c3040000-0000-0000-0000-00000000000' || g)::uuid, 'general_member', 'active'
FROM generate_series(1, 4) g;
INSERT INTO greekmatch_birthdates (user_id, birth_date)
SELECT ('c3040000-0000-0000-0000-00000000000' || g)::uuid, current_date - interval '21 years' FROM unnest(ARRAY[1, 2, 4]) g;
INSERT INTO greekmatch_profiles (user_id, org_id, display_name)
SELECT ('c3040000-0000-0000-0000-00000000000' || g)::uuid, 'c304aaaa-0000-0000-0000-000000000000', 'P' || g FROM generate_series(1, 4) g;

-- One campus and open choices, so these checks are about something else.
UPDATE organizations SET campus = 'Sample U' WHERE invite_code LIKE 'C304%';
UPDATE greekmatch_profiles SET same_org_ok = true, interested_in = '{everyone}';

CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'c3040000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.others() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.greekmatch_cards();
$$;
SET LOCAL ROLE authenticated;

-- ── Age ──────────────────────────────────────────────────────
DO $$ BEGIN PERFORM pg_temp.sign_in(3); END $$;
SELECT throws_ok($$SELECT greekmatch_set_birth_date((current_date - interval '17 years')::date)$$, '22023', NULL, 'under 18 is refused');
SELECT throws_ok($$UPDATE greekmatch_profiles SET age = 25, paused = false WHERE user_id = auth.uid()$$, '22023', NULL, 'typing an age is not enough');
SELECT is(pg_temp.others(), 0::bigint, 'and nobody is shown');
SELECT lives_ok($$SELECT greekmatch_set_birth_date((current_date - interval '19 years')::date)$$, 'an adult saves their date of birth');
SELECT throws_ok($$SELECT greekmatch_set_birth_date((current_date - interval '25 years')::date)$$, '23505', NULL, 'and cannot change it');
SELECT lives_ok($$UPDATE greekmatch_profiles SET age = 29 WHERE user_id = auth.uid()$$, 'saving works');
SELECT is((SELECT age FROM greekmatch_profiles WHERE user_id = auth.uid()), 19, 'with the age worked out, not typed');
SELECT is((SELECT count(*) FROM greekmatch_birthdates), 1::bigint, 'nobody else''s date of birth can be read');
SELECT throws_ok($$INSERT INTO greekmatch_birthdates (user_id, birth_date) VALUES (auth.uid(), '1990-01-01')$$, '42501', NULL, 'nor written directly');
SELECT throws_ok($$SELECT greekmatch_eligible('c3040000-0000-0000-0000-000000000001')$$, '42501', NULL, 'nor can anyone ask about others');

-- ── Membership ───────────────────────────────────────────────
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT is(pg_temp.others(), 3::bigint, 'members see each other');
RESET ROLE;
UPDATE org_members SET status = 'removed' WHERE user_id = 'c3040000-0000-0000-0000-000000000004';
UPDATE org_members SET status = 'suspended' WHERE user_id = 'c3040000-0000-0000-0000-000000000003';
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.others(), 1::bigint, 'former and suspended members disappear');
SELECT throws_ok($$INSERT INTO greekmatch_interactions (actor_id, target_id, action)
  VALUES (auth.uid(), 'c3040000-0000-0000-0000-000000000004', 'like')$$, '42501', NULL, 'and cannot be liked');
DO $$ BEGIN PERFORM pg_temp.sign_in(4); END $$;
SELECT is(pg_temp.others(), 0::bigint, 'and see nobody');

-- ── The platform switch ──────────────────────────────────────
RESET ROLE;
INSERT INTO platform_settings (key, value) VALUES ('feature_flags', '{"greekmatch":false}')
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT is(pg_temp.others(), 0::bigint, 'switched off for everyone, nobody is shown');

SELECT * FROM finish();
ROLLBACK;
