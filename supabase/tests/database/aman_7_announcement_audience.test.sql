-- Announcements are read by the people they were posted for (migration 359).
-- People: 1 president (posts), 2 plain member, 3 new member, 4 alumnus,
-- 5 member who owes dues, 6 suspended member, 7 another chapter's owner, 8 treasurer,
-- 9 plain member holding a custom seat, 10 alumnus who owes dues.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a3590000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p359-' || g || '@test.local' FROM generate_series(1, 10) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a359aaaa-0000-0000-0000-000000000000', 'News chapter', 'fraternity', 'A7NEWS01', 'a7-news-one'),
  ('a359bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A7NEWS02', 'a7-news-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000001', 'president', 'active'),
  ('a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000003', 'general_member', 'active'),
  ('a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000004', 'general_member', 'active'),
  ('a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000005', 'general_member', 'active'),
  ('a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000006', 'treasurer', 'suspended'),
  ('a359bbbb-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000007', 'owner', 'active'),
  ('a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000008', 'treasurer', 'active'),
  ('a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000009', 'general_member', 'active'),
  ('a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000010', 'general_member', 'active');
INSERT INTO org_positions (id, org_id, key, title) VALUES
  ('a3592000-0000-0000-0000-000000000001', 'a359aaaa-0000-0000-0000-000000000000', 'house_manager_359', 'House manager');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES
  ('a359aaaa-0000-0000-0000-000000000000', 'a3592000-0000-0000-0000-000000000001', 'a3590000-0000-0000-0000-000000000009');

-- Member records with their status, whether or not a trigger made them already.
INSERT INTO member_profiles (org_id, user_id, full_name, email)
SELECT 'a359aaaa-0000-0000-0000-000000000000', u.id, 'Person ' || right(u.id::text, 1), u.email
FROM auth.users u
WHERE u.email LIKE 'p359-%' AND u.email <> 'p359-7@test.local'
  AND NOT EXISTS (SELECT 1 FROM member_profiles mp WHERE mp.user_id = u.id AND mp.org_id = 'a359aaaa-0000-0000-0000-000000000000');
UPDATE member_profiles SET membership_status = 'active', payment_status = 'current'
  WHERE org_id = 'a359aaaa-0000-0000-0000-000000000000';
UPDATE member_profiles SET membership_status = 'new_member' WHERE user_id = 'a3590000-0000-0000-0000-000000000003';
UPDATE member_profiles SET membership_status = 'alumni' WHERE user_id = 'a3590000-0000-0000-0000-000000000004';
UPDATE member_profiles SET payment_status = 'overdue' WHERE user_id = 'a3590000-0000-0000-0000-000000000005';
UPDATE member_profiles SET membership_status = 'alumni', payment_status = 'overdue' WHERE user_id = 'a3590000-0000-0000-0000-000000000010';

INSERT INTO announcements (id, org_id, author_id, title, body, audience) VALUES
  ('a3591000-0000-0000-0000-000000000001', 'a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000001', 'All', 'x', '{all}'),
  ('a3591000-0000-0000-0000-000000000002', 'a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000001', 'Officers', 'x', '{officers}'),
  ('a3591000-0000-0000-0000-000000000003', 'a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000001', 'New members', 'x', '{new_members}'),
  ('a3591000-0000-0000-0000-000000000004', 'a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000001', 'Alumni', 'x', '{alumni}'),
  ('a3591000-0000-0000-0000-000000000005', 'a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000001', 'Unpaid', 'x', '{unpaid}'),
  ('a3591000-0000-0000-0000-000000000006', 'a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000001', 'No group', 'x', NULL),
  ('a3591000-0000-0000-0000-000000000007', 'a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000001', 'Active', 'x', '{active}'),
  ('a3591000-0000-0000-0000-000000000008', 'a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000001', 'Empty', 'x', '{}'),
  ('a3591000-0000-0000-0000-000000000009', 'a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000001', 'Mixed', 'x', '{officers,all}'),
  ('a3591000-0000-0000-0000-000000000010', 'a359aaaa-0000-0000-0000-000000000000', 'a3590000-0000-0000-0000-000000000002', 'Old post', 'x', '{officers}');

CREATE FUNCTION pg_temp.act_as(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'a3590000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.notified(n int) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(n2.title, ', ' ORDER BY a.id), '')
  FROM public.notifications n2
  JOIN public.announcements a ON a.title = n2.title AND a.org_id = n2.org_id
  WHERE n2.org_id = 'a359aaaa-0000-0000-0000-000000000000'
    AND n2.user_id = ('a3590000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid;
$$;
CREATE FUNCTION pg_temp.seen() RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(title, ', ' ORDER BY id), '') FROM public.announcements WHERE org_id = 'a359aaaa-0000-0000-0000-000000000000';
$$;

SET LOCAL ROLE authenticated;

SELECT pg_temp.act_as(1);
SELECT is(pg_temp.seen(), 'All, Officers, New members, Alumni, Unpaid, No group, Active, Empty, Mixed, Old post', 'the president, who posts announcements, reads every one');

SELECT pg_temp.act_as(8);
SELECT is(pg_temp.seen(), 'All, Officers, New members, Alumni, Unpaid, No group, Active, Empty, Mixed, Old post', 'an officer reads every one');

SELECT pg_temp.act_as(2);
SELECT is(pg_temp.seen(), 'All, No group, Active, Empty, Mixed, Old post', 'a plain member reads the ones for everyone, and the one they wrote');

SELECT pg_temp.act_as(3);
SELECT is(pg_temp.seen(), 'All, New members, No group, Active, Empty, Mixed', 'a new member also reads the one for new members');

SELECT pg_temp.act_as(4);
SELECT is(pg_temp.seen(), 'All, Alumni, No group, Active, Empty, Mixed', 'an alumnus also reads the one for alumni');

SELECT pg_temp.act_as(5);
SELECT is(pg_temp.seen(), 'All, Unpaid, No group, Active, Empty, Mixed', 'a member who owes dues also reads the one about dues');

SELECT pg_temp.act_as(6);
SELECT is(pg_temp.seen(), 'All, No group, Active, Empty, Mixed', 'a suspended officer reads no officer announcement');

SELECT pg_temp.act_as(9);
SELECT is(pg_temp.seen(), 'All, Officers, New members, Alumni, Unpaid, No group, Active, Empty, Mixed, Old post', 'someone holding a current seat reads them as an officer');

SELECT pg_temp.act_as(10);
SELECT is(pg_temp.seen(), 'All, Alumni, No group, Active, Empty, Mixed', 'an alumnus who owes dues is not sent the dues one');

SELECT pg_temp.act_as(7);
SELECT is(pg_temp.seen(), '', 'another chapter''s owner reads none');

SELECT pg_temp.act_as(2);
SELECT throws_ok($$SELECT * FROM announcement_member_keys('a359aaaa-0000-0000-0000-000000000000')$$, '42501', NULL,
  'a member cannot list the chapter''s groups');
SELECT throws_ok($$INSERT INTO announcements (org_id, title, body, audience) VALUES ('a359aaaa-0000-0000-0000-000000000000', 'Mine', 'x', '{all}')$$,
  '42501', NULL, 'a plain member still cannot post one');

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT is((SELECT count(*)::int FROM announcements), 0, 'a signed-out person reads none');

RESET ROLE;
SELECT is(pg_temp.notified(2), 'All, No group, Active, Empty, Mixed', 'a plain member is notified of the ones for everyone only');
SELECT is(pg_temp.notified(3), 'All, New members, No group, Active, Empty, Mixed', 'a new member is also notified of the one for new members');
SELECT is(pg_temp.notified(9), 'All, Officers, No group, Active, Empty, Mixed, Old post', 'a seat holder is notified of the officer ones, not other groups');
SELECT is(pg_temp.notified(7), '', 'another chapter is notified of none');
SELECT is((SELECT count(*)::int FROM pg_policies WHERE schemaname = 'public' AND tablename = 'announcements' AND cmd IN ('SELECT', 'ALL')), 1,
  'one reading rule on the table');

SELECT * FROM finish();
ROLLBACK;
