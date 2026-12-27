-- People named in a standards case. Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a0000000-0000-0000-0000-00000000000' || n)::uuid, 'person' || n || '@test.local' FROM generate_series(1, 9) n;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'ALPHA123', 'alphaslug'),
  ('bbbbbbbb-0000-0000-0000-000000000000', 'Beta',  'fraternity', 'BETA1234', 'betaslug');
-- 1 president, 2 standards chair, 3 vice president, 4 member, 5 suspended advisor,
-- 6 another chapter's president, 7 social chair, 8 treasurer with a standards seat, 9 a second member
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000001', 'president', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000002', 'standards_chair', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000003', 'vice_president', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 'general_member', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000005', 'advisor', 'suspended'),
  ('bbbbbbbb-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000006', 'president', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000007', 'social_chair', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000008', 'treasurer', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000009', 'general_member', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email)
SELECT ('a2000000-0000-0000-0000-00000000000' || n)::uuid,
  CASE WHEN n = 6 THEN 'bbbbbbbb-0000-0000-0000-000000000000' ELSE 'aaaaaaaa-0000-0000-0000-000000000000' END::uuid,
  ('a0000000-0000-0000-0000-00000000000' || n)::uuid, 'Person ' || n, 'person' || n || '@test.local'
FROM generate_series(1, 9) n;

-- c1 names the standards chair as respondent. c2 is about member 4 and also names the vice president. c3 names member 9 only.
INSERT INTO standards_cases (id, org_id, respondent_id, named_member_ids, case_type, description, status) VALUES
  ('a9100000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000002', '{}', 'conduct', 'one', 'open'),
  ('a9100000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000004', '{a2000000-0000-0000-0000-000000000003}', 'conduct', 'two', 'open'),
  ('a9100000-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000009', '{}', 'conduct', 'three', 'open');
INSERT INTO sanction_obligations (id, org_id, case_id, member_id, kind, description) VALUES
  ('a9400000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'a9100000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000002', 'education', 'chair module'),
  ('a9400000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'a9100000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000004', 'education', 'member module');

INSERT INTO org_positions (id, org_id, key, title) VALUES
  ('a9500000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'standards_reader', 'Standards reader');
INSERT INTO position_permissions (position_id, permission) VALUES ('a9500000-0000-0000-0000-000000000001', 'view_standards');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a9500000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000008');

CREATE FUNCTION pg_temp.be(n int) RETURNS void LANGUAGE sql AS
  $$ SELECT set_config('request.jwt.claims', format('{"sub":"a0000000-0000-0000-0000-00000000000%s","role":"authenticated"}', n), true) $$;
CREATE FUNCTION pg_temp.cases() RETURNS text LANGUAGE sql AS
  $$ SELECT coalesce(string_agg(description, ',' ORDER BY id), '') FROM standards_cases $$;
CREATE FUNCTION pg_temp.todo() RETURNS text LANGUAGE sql AS
  $$ SELECT coalesce(string_agg(description, ',' ORDER BY id), '') FROM sanction_obligations $$;
CREATE FUNCTION pg_temp.changed(sql text) RETURNS bigint LANGUAGE plpgsql AS
  $$ DECLARE n bigint; BEGIN EXECUTE sql; GET DIAGNOSTICS n = ROW_COUNT; RETURN n; END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

SELECT is((SELECT named_user_ids FROM standards_cases WHERE id = 'a9100000-0000-0000-0000-000000000002'),
  '{a0000000-0000-0000-0000-000000000003,a0000000-0000-0000-0000-000000000004}'::uuid[], 'a case records everyone it names');

SET LOCAL ROLE authenticated;

-- ── An officer who is not named does everything ──
SELECT pg_temp.be(1);
SELECT is(pg_temp.cases(), 'one,two,three', 'the president, not named anywhere, opens every case');
SELECT is(pg_temp.todo(), 'chair module,member module', 'and every obligation');
SELECT is(pg_temp.changed($$ UPDATE standards_cases SET status = 'resolved' WHERE id = 'a9100000-0000-0000-0000-000000000001' $$), 1::bigint, 'and decides the case that names the standards chair');
SELECT lives_ok($$ INSERT INTO sanction_obligations (org_id, case_id, member_id, kind, description) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a9100000-0000-0000-0000-000000000003', 'a2000000-0000-0000-0000-000000000009', 'other', 'essay') $$, 'and adds an obligation');
SELECT is(pg_temp.changed($$ DELETE FROM sanction_obligations WHERE description = 'essay' $$), 1::bigint, 'and removes one');
SELECT lives_ok($$ INSERT INTO standards_cases (id, org_id, respondent_id, case_type, description) VALUES
  ('a9100000-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000009', 'dues', 'four') RETURNING id $$, 'and opens a new case');
SELECT is(pg_temp.changed($$ DELETE FROM standards_cases WHERE description = 'four' $$), 1::bigint, 'and deletes one');
SELECT throws_ok($$ INSERT INTO standards_cases (org_id, respondent_id, case_type, description) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000001', 'other', 'mine') $$, '42501', NULL, 'another officer opens a case that names them');
SELECT throws_ok($$ UPDATE standards_cases SET named_member_ids = '{a2000000-0000-0000-0000-000000000001}' WHERE id = 'a9100000-0000-0000-0000-000000000003' $$,
  '42501', NULL, 'and another officer adds them to one');

-- ── The respondent, who is the standards chair ──
SELECT pg_temp.be(2);
SELECT is(pg_temp.cases(), 'two,three', 'the standards chair opens the cases that do not name them');
SELECT is(pg_temp.todo(), 'chair module,member module', 'and still sees their own obligation');
SELECT is(pg_temp.changed($$ UPDATE standards_cases SET status = 'closed' WHERE id = 'a9100000-0000-0000-0000-000000000001' $$), 0::bigint, 'does not decide a case that names them');
SELECT is(pg_temp.changed($$ UPDATE standards_cases SET respondent_id = NULL WHERE id = 'a9100000-0000-0000-0000-000000000001' $$), 0::bigint, 'does not change who it names');
SELECT is(pg_temp.changed($$ UPDATE sanction_obligations SET status = 'waived' WHERE id = 'a9400000-0000-0000-0000-000000000001' $$), 0::bigint, 'does not finish their own obligation');
SELECT is(pg_temp.changed($$ DELETE FROM sanction_obligations WHERE id = 'a9400000-0000-0000-0000-000000000001' $$), 0::bigint, 'does not remove it');
SELECT throws_ok($$ INSERT INTO sanction_obligations (org_id, case_id, kind, description) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a9100000-0000-0000-0000-000000000001', 'other', 'x') $$, '42501', NULL, 'does not add one to that case');
SELECT throws_ok($$ UPDATE sanction_obligations SET case_id = 'a9100000-0000-0000-0000-000000000001' WHERE id = 'a9400000-0000-0000-0000-000000000002' $$, '42501', NULL, 'does not move one into it');
SELECT is(pg_temp.changed($$ UPDATE standards_cases SET notes = 'ok' WHERE id = 'a9100000-0000-0000-0000-000000000002' $$), 1::bigint, 'still works on other cases');

-- ── Someone else named in a case ──
SELECT pg_temp.be(3);
SELECT is(pg_temp.cases(), 'one,three', 'a vice president named besides the respondent does not open that case');
SELECT is(pg_temp.todo(), 'chair module', 'nor its obligations');
SELECT is(pg_temp.changed($$ UPDATE standards_cases SET named_member_ids = '{}' WHERE id = 'a9100000-0000-0000-0000-000000000002' $$), 0::bigint, 'nor take themselves off it');

-- ── Access from a seat follows the same rule ──
SELECT pg_temp.be(8);
SELECT is(pg_temp.cases(), 'one,two,three', 'someone whose seat lets them read cases reads them');
SELECT pg_temp.be(1);
UPDATE standards_cases SET named_member_ids = '{a2000000-0000-0000-0000-000000000008}' WHERE id = 'a9100000-0000-0000-0000-000000000003';
SELECT pg_temp.be(8);
SELECT is(pg_temp.cases(), 'one,two', 'except one that names them');

-- ── Everyone else ──
SELECT pg_temp.be(4);
SELECT is(pg_temp.cases(), '', 'a member does not open cases');
SELECT is(pg_temp.todo(), 'member module', 'and sees their own obligation');
SELECT is(pg_temp.changed($$ UPDATE sanction_obligations SET status = 'done' $$), 0::bigint, 'without changing it');
SELECT throws_ok($$ INSERT INTO standards_cases (org_id, case_type, description) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'other', 'x') $$, '42501', NULL, 'a member does not open a new case');
SELECT pg_temp.be(5);
SELECT is(pg_temp.cases() || pg_temp.todo(), '', 'a suspended advisor sees nothing');
SELECT is(pg_temp.changed($$ UPDATE standards_cases SET notes = 'x' $$), 0::bigint, 'and changes nothing');
SELECT pg_temp.be(6);
SELECT is(pg_temp.cases() || pg_temp.todo(), '', 'another chapter sees nothing');
SELECT is(pg_temp.changed($$ UPDATE standards_cases SET notes = 'x' $$) + pg_temp.changed($$ DELETE FROM standards_cases $$), 0::bigint, 'and changes nothing');
SELECT pg_temp.be(7);
SELECT is(pg_temp.cases() || pg_temp.todo(), '', 'an officer without standards access sees nothing');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT is((SELECT count(*) FROM standards_cases), 0::bigint, 'a signed-out person sees no cases');
SELECT is((SELECT count(*) FROM sanction_obligations), 0::bigint, 'and no obligations');
SELECT throws_ok($$ SELECT is_named_in_standards_case('a9100000-0000-0000-0000-000000000001') $$, '42501', NULL, 'and can''t ask who a case names');
RESET ROLE;

-- ── Being named lasts when the roster changes, and ends when an officer corrects it ──
DELETE FROM member_profiles WHERE id IN ('a2000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000003');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('a2000000-0000-0000-0000-000000000012', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000002', 'Person 2', 'person2@test.local');
SET LOCAL ROLE authenticated;
SELECT pg_temp.be(2);
SELECT is(pg_temp.cases(), 'two,three', 'a respondent with a new roster entry is still named');
SELECT pg_temp.be(3);
SELECT is(pg_temp.cases(), 'one,three', 'so is someone else whose entry was removed');
SELECT pg_temp.be(1);
UPDATE standards_cases SET notes = 'x', named_user_ids = '{}' WHERE id = 'a9100000-0000-0000-0000-000000000001';
SELECT is((SELECT named_user_ids FROM standards_cases WHERE id = 'a9100000-0000-0000-0000-000000000001'),
  '{a0000000-0000-0000-0000-000000000002}'::uuid[], 'other edits keep them');
UPDATE standards_cases SET named_member_ids = '{a2000000-0000-0000-0000-000000000009,a2000000-0000-0000-0000-000000000004}' WHERE id = 'a9100000-0000-0000-0000-000000000003';
UPDATE standards_cases SET named_member_ids = '{a2000000-0000-0000-0000-000000000004}', respondent_id = 'a2000000-0000-0000-0000-000000000009' WHERE id = 'a9100000-0000-0000-0000-000000000003';
UPDATE standards_cases SET named_member_ids = '{}' WHERE id = 'a9100000-0000-0000-0000-000000000003';
SELECT is((SELECT named_user_ids FROM standards_cases WHERE id = 'a9100000-0000-0000-0000-000000000003'),
  '{a0000000-0000-0000-0000-000000000009}'::uuid[], 'an unnamed officer can take someone off a case');
RESET ROLE;

-- ── Every active officer role is covered, and closing a case by finishing obligations still works ──
SELECT is((SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND permissive = 'RESTRICTIVE'
  AND policyname LIKE '%not_named%' AND tablename IN ('standards_cases', 'sanction_obligations')), 5::bigint, 'the rule sits on top of every other policy');
SET LOCAL ROLE authenticated;
SELECT pg_temp.be(1);
UPDATE sanction_obligations SET status = 'done' WHERE id = 'a9400000-0000-0000-0000-000000000001';
SELECT is((SELECT status FROM standards_cases WHERE id = 'a9100000-0000-0000-0000-000000000001'), 'closed', 'the last finished obligation still closes a resolved case');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
