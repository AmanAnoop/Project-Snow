-- A club election candidate belongs to the election's club (migration 306). Run with: supabase test db
-- Person 1 owns both clubs, so only the new rule can refuse a mix. Person 2 is a member, 3 a suspended owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) SELECT ('a3060000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p306-' || g || '@test.local' FROM generate_series(1, 3) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a306aaaa-0000-0000-0000-000000000000', 'Chess', 'general_org', 'A306ONE1', 'a306-one'), ('a306bbbb-0000-0000-0000-000000000000', 'Debate', 'general_org', 'A306TWO2', 'a306-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a306aaaa-0000-0000-0000-000000000000', 'a3060000-0000-0000-0000-000000000001', 'owner', 'active'), ('a306bbbb-0000-0000-0000-000000000000', 'a3060000-0000-0000-0000-000000000001', 'owner', 'active'),
  ('a306aaaa-0000-0000-0000-000000000000', 'a3060000-0000-0000-0000-000000000002', 'general_member', 'active'), ('a306aaaa-0000-0000-0000-000000000000', 'a3060000-0000-0000-0000-000000000003', 'owner', 'suspended');
INSERT INTO member_profiles (id, org_id, full_name, email) VALUES
  ('a3062000-0000-0000-0000-00000000000a', 'a306aaaa-0000-0000-0000-000000000000', 'Ann', 'a@p306.test'), ('a3062000-0000-0000-0000-00000000000b', 'a306bbbb-0000-0000-0000-000000000000', 'Bea', 'b@p306.test');
INSERT INTO club_elections (id, org_id, title, position) VALUES
  ('a3064000-0000-0000-0000-00000000000a', 'a306aaaa-0000-0000-0000-000000000000', 'Spring', 'President'), ('a3064000-0000-0000-0000-00000000000b', 'a306bbbb-0000-0000-0000-000000000000', 'Spring', 'President');

CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'a3060000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
$$;
-- Adds a candidate: which club, whose election, whose member.
CREATE FUNCTION pg_temp.stand(club text, election text, member text) RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO club_election_candidates (org_id, election_id, member_id, display_name) VALUES (%L, %L, %L, %L)',
    'a306' || repeat(club, 4) || '-0000-0000-0000-000000000000', 'a3064000-0000-0000-0000-00000000000' || election, 'a3062000-0000-0000-0000-00000000000' || member, 'Someone');
$$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.sign_in(1);
SELECT lives_ok(pg_temp.stand('a', 'a', 'a'), 'a member stands in their own club');
SELECT lives_ok(pg_temp.stand('a', 'a', NULL), 'or someone who isn''t on the roster');
SELECT throws_ok(pg_temp.stand('a', 'b', 'a'), '23514', 'That election isn''t in this club.', 'not in another club''s election');
SELECT throws_ok(pg_temp.stand('a', 'b', NULL), '23514', 'That election isn''t in this club.', 'with or without a member');
SELECT throws_ok(pg_temp.stand('b', 'a', 'b'), '23514', 'That election isn''t in this club.', 'whichever club is named');
SELECT throws_ok(pg_temp.stand('a', 'a', 'b'), '23514', 'That member isn''t in this club.', 'nor with another club''s member');
SELECT throws_ok($$UPDATE club_election_candidates SET election_id = 'a3064000-0000-0000-0000-00000000000b'$$, '23514', NULL, 'a candidate can''t be moved to another club''s election');
SELECT throws_ok($$UPDATE club_election_candidates SET member_id = 'a3062000-0000-0000-0000-00000000000b'$$, '23514', NULL, 'or given another club''s member');
SELECT throws_ok($$UPDATE club_election_candidates SET org_id = 'a306bbbb-0000-0000-0000-000000000000'$$, '23514', NULL, 'or moved to another club');
SELECT lives_ok($$UPDATE club_election_candidates SET statement = 'Vote for me'$$, 'the rest can be edited');
SELECT pg_temp.sign_in(2);
SELECT throws_ok(pg_temp.stand('a', 'a', 'a'), '42501', NULL, 'a member can''t add candidates');
SELECT pg_temp.sign_in(3);
SELECT throws_ok(pg_temp.stand('a', 'a', 'a'), '42501', NULL, 'nor a suspended owner');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok(pg_temp.stand('a', 'a', 'a'), '42501', NULL, 'nor someone signed out');
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
SELECT lives_ok($$DELETE FROM member_profiles WHERE id = 'a3062000-0000-0000-0000-00000000000a'$$, 'a candidate can leave the roster');
SELECT is((SELECT count(*) FROM club_election_candidates WHERE org_id = 'a306aaaa-0000-0000-0000-000000000000' AND member_id IS NULL), 2::bigint, 'and stays on the ballot by name');

SELECT * FROM finish();
ROLLBACK;
