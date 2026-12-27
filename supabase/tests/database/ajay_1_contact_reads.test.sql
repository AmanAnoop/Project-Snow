-- Who reads donor contacts, club applications and team waivers (migration 271).
-- Run with: supabase test db
-- People: 1 treasurer, 2 philanthropy chair, 3 social chair, 4 captain, 5 player (the
-- person on the waiver), 6 another member, 7 suspended treasurer, 8 another chapter's
-- owner, 9 suspended player with a waiver.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a2320000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p232-' || g || '@test.local' FROM generate_series(1, 9) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a232aaaa-0000-0000-0000-000000000000', 'Reading team', 'club_sports', 'A232ONE1', 'a232-one'),
  ('a232bbbb-0000-0000-0000-000000000000', 'Other team', 'club_sports', 'A232TWO2', 'a232-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 8 THEN 'a232bbbb-0000-0000-0000-000000000000' ELSE 'a232aaaa-0000-0000-0000-000000000000' END::uuid,
       ('a2320000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'treasurer', 'active'), (2, 'philanthropy_chair', 'active'), (3, 'social_chair', 'active'), (4, 'captain', 'active'),
  (5, 'player', 'active'), (6, 'general_member', 'active'), (7, 'treasurer', 'suspended'), (8, 'owner', 'active'), (9, 'player', 'suspended')) AS p(n, role, status);
INSERT INTO member_profiles (id, org_id, user_id, full_name, email)
SELECT ('a2322000-0000-0000-0000-' || right(user_id::text, 12))::uuid, org_id, user_id, 'Person', right(user_id::text, 12) || '@p232.test'
FROM org_members WHERE org_id IN ('a232aaaa-0000-0000-0000-000000000000', 'a232bbbb-0000-0000-0000-000000000000');
INSERT INTO philanthropy_campaigns (id, org_id, title, is_active) VALUES
  ('a2327000-0000-0000-0000-000000000001', 'a232aaaa-0000-0000-0000-000000000000', 'Food drive', true);
INSERT INTO donations (campaign_id, org_id, donor_name, donor_email, amount, is_anonymous) VALUES
  ('a2327000-0000-0000-0000-000000000001', 'a232aaaa-0000-0000-0000-000000000000', 'Pat Open', 'pat@donor.test', 20, false),
  ('a2327000-0000-0000-0000-000000000001', 'a232aaaa-0000-0000-0000-000000000000', 'Quinn Quiet', 'quinn@donor.test', 30, true);
INSERT INTO club_membership_applications (org_id, full_name, email) VALUES
  ('a232aaaa-0000-0000-0000-000000000000', 'Applicant A', 'applicant@test.local');
INSERT INTO sports_waivers (org_id, member_id, waiver_type, status) VALUES
  ('a232aaaa-0000-0000-0000-000000000000', 'a2322000-0000-0000-0000-000000000005', 'medical', 'completed'),
  ('a232aaaa-0000-0000-0000-000000000000', 'a2322000-0000-0000-0000-000000000009', 'medical', 'completed');

-- What each person sees: rows, and the total given.
CREATE TEMP TABLE seen (n int, given numeric, contacts bigint, emails text, applications bigint, waivers bigint);
GRANT ALL ON seen TO authenticated;
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  FOR i IN 1..9 LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', 'a2320000-0000-0000-0000-' || lpad(i::text, 12, '0'), 'role', 'authenticated')::text, true);
    INSERT INTO seen SELECT i, (SELECT sum(amount) FROM donations),
      (SELECT count(*) FROM donor_contacts('a232aaaa-0000-0000-0000-000000000000')),
      (SELECT string_agg(donor_email, ',' ORDER BY donor_email) FROM donor_contacts('a232aaaa-0000-0000-0000-000000000000')),
      (SELECT count(*) FROM club_membership_applications), (SELECT count(*) FROM sports_waivers);
  END LOOP;
END;
$$;
RESET ROLE;
SELECT results_eq('SELECT * FROM seen ORDER BY n', $$VALUES
  (1, 50::numeric, 2::bigint, 'pat@donor.test,quinn@donor.test', 1::bigint, 2::bigint),
  (2, 50, 2, 'pat@donor.test', 1, 2),
  (3, 50, 0, NULL, 1, 2),
  (4, 50, 0, NULL, 1, 2),
  (5, 50, 0, NULL, 0, 1),
  (6, 50, 0, NULL, 0, 0),
  (7, 50, 0, NULL, 0, 0),
  (8, NULL, 0, NULL, 0, 0),
  (9, 50, 0, NULL, 0, 1)$$, 'each person sees what their job needs, and members still see the total');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a2320000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT throws_ok($$SELECT donor_email FROM donations$$, '42501', NULL, 'contact details are not read from the table, even by the treasurer');
SELECT throws_ok($$SELECT donor_name FROM donations$$, '42501', NULL, 'nor are names');

-- The waiver form still works: the player signs again, the captain records one.
SELECT set_config('request.jwt.claims', '{"sub":"a2320000-0000-0000-0000-000000000005","role":"authenticated"}', true);
SELECT lives_ok($$INSERT INTO sports_waivers (org_id, member_id, waiver_type, status) VALUES
  ('a232aaaa-0000-0000-0000-000000000000', 'a2322000-0000-0000-0000-000000000005', 'medical', 'completed')
  ON CONFLICT (org_id, member_id, waiver_type) DO UPDATE SET signed_at = now()$$, 'the player signs their waiver again');
SELECT throws_ok($$INSERT INTO sports_waivers (org_id, member_id, waiver_type, status) VALUES
  ('a232aaaa-0000-0000-0000-000000000000', 'a2322000-0000-0000-0000-000000000006', 'medical', 'completed')$$, '42501', NULL, 'but not someone else''s');
SELECT set_config('request.jwt.claims', '{"sub":"a2320000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT throws_ok($$INSERT INTO sports_waivers (org_id, member_id, waiver_type, status) VALUES
  ('a232aaaa-0000-0000-0000-000000000000', 'a2322000-0000-0000-0000-000000000006', 'medical', 'completed')$$, '42501', NULL, 'the captain can''t sign for a member (a paper copy has its own test)');
SELECT lives_ok($$UPDATE club_membership_applications SET status = 'interview' WHERE full_name = 'Applicant A'$$, 'and moves an application along');
SELECT is((SELECT status FROM club_membership_applications), 'interview', 'which is saved');

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok($$SELECT amount FROM donations$$, '42501', NULL, 'a signed-out person reads no donations');
SELECT throws_ok($$SELECT * FROM donor_contacts('a232aaaa-0000-0000-0000-000000000000')$$, '42501', NULL, 'or donor contacts');
SELECT is((SELECT count(*) FROM club_membership_applications) + (SELECT count(*) FROM sports_waivers), 0::bigint, 'or applications, or waivers');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
