-- Agent 14: people, home and settings (migrations 210-217). Run with: supabase test db
-- Each access rule is checked by acting as that person straight against the database.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- ── Fixtures (as postgres) ───────────────────────────────────
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('d0000000-0000-0000-0000-000000000001', 'owner@test.local', now()),
  ('d0000000-0000-0000-0000-000000000002', 'president@test.local', now()),
  ('d0000000-0000-0000-0000-000000000003', 'treasurer@test.local', now()),
  ('d0000000-0000-0000-0000-000000000004', 'member@test.local', now()),
  ('d0000000-0000-0000-0000-000000000005', 'other@test.local', now()),
  ('d0000000-0000-0000-0000-000000000006', 'imported@test.local', now()),
  ('d0000000-0000-0000-0000-000000000007', 'stranger@test.local', now()),
  ('d0000000-0000-0000-0000-000000000008', 'removed@test.local', now()),
  ('d0000000-0000-0000-0000-000000000009', 'nextpres@test.local', now()),
  ('e0000000-0000-0000-0000-000000000001', 'outsider@test.local', now());

INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('dddddddd-0000-0000-0000-000000000000', 'Delta', 'fraternity', 'DELTA123', 'deltaslug'),
  ('eeeeeeee-0000-0000-0000-000000000000', 'Epsilon', 'fraternity', 'EPSI1234', 'epsislug');

INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('dddddddd-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000001', 'owner', 'active'),
  ('dddddddd-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000002', 'president', 'active'),
  ('dddddddd-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000003', 'treasurer', 'active'),
  ('dddddddd-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000004', 'general_member', 'active'),
  ('dddddddd-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000005', 'general_member', 'active'),
  ('dddddddd-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000008', 'general_member', 'active'),
  ('dddddddd-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000009', 'general_member', 'active'),
  ('eeeeeeee-0000-0000-0000-000000000000', 'e0000000-0000-0000-0000-000000000001', 'owner', 'active');
UPDATE org_members SET status = 'removed' WHERE user_id = 'd0000000-0000-0000-0000-000000000008';

INSERT INTO member_profiles (id, org_id, user_id, full_name, email, phone, birthday, emergency_contact_name, emergency_contact_phone, notes) VALUES
  ('d2000000-0000-0000-0000-000000000003', 'dddddddd-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000003', 'Treasurer T', 'treasurer@test.local', '555-0103', '2004-01-03', 'Mom T', '555-9103', NULL),
  ('d2000000-0000-0000-0000-000000000004', 'dddddddd-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000004', 'Member M', 'member@test.local', '555-0104', '2004-01-04', 'Mom M', '555-9104', 'Officer note about M'),
  ('d2000000-0000-0000-0000-000000000005', 'dddddddd-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000005', 'Other O', 'other@test.local', '555-0105', '2004-01-05', 'Dad O', '555-9105', NULL),
  ('d2000000-0000-0000-0000-000000000006', 'dddddddd-0000-0000-0000-000000000000', NULL, 'Imported I', 'Imported@test.local', NULL, NULL, NULL, NULL, NULL),
  ('d2000000-0000-0000-0000-000000000008', 'dddddddd-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000008', 'Removed R', 'removed@test.local', NULL, NULL, NULL, NULL, NULL),
  ('d2000000-0000-0000-0000-000000000009', 'dddddddd-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000009', 'Next P', 'nextpres@test.local', NULL, NULL, NULL, NULL, NULL);
UPDATE member_profiles SET membership_status = 'removed' WHERE id = 'd2000000-0000-0000-0000-000000000008';

INSERT INTO org_health_scores (org_id, period, composite_score) VALUES
  ('dddddddd-0000-0000-0000-000000000000', 'current', 70);

INSERT INTO photos (org_id, url, storage_path, status, created_at)
SELECT 'dddddddd-0000-0000-0000-000000000000', 'p' || g, 'dddddddd-0000-0000-0000-000000000000/p' || g, 'approved', now() - interval '1 day'
FROM generate_series(1, 450) g;

-- ── Item 10: private member details ──────────────────────────
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000005","role":"authenticated"}', true);

SELECT is((SELECT full_name FROM member_profiles WHERE id = 'd2000000-0000-0000-0000-000000000004'), 'Member M',
  'a member still reads another member''s name');
SELECT throws_ok($$SELECT phone FROM member_profiles WHERE id = 'd2000000-0000-0000-0000-000000000004'$$, '42501', NULL,
  'a member cannot read another member''s phone from the table');
SELECT throws_ok($$SELECT emergency_contact_phone FROM member_profiles$$, '42501', NULL,
  'a member cannot read emergency contacts from the table');
SELECT throws_ok($$SELECT * FROM member_profiles$$, '42501', NULL,
  'select * is refused, so private columns cannot slip out');
SELECT is((SELECT count(*) FROM public.member_private_details('dddddddd-0000-0000-0000-000000000000')), 1::bigint,
  'a member gets private details for one row only');
SELECT is((SELECT phone FROM public.member_private_details('dddddddd-0000-0000-0000-000000000000')), '555-0105',
  'and it is their own');
SELECT is((SELECT phone FROM public.my_member_profile('dddddddd-0000-0000-0000-000000000000')), '555-0105',
  'my_member_profile returns the caller''s own phone');

SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT notes FROM public.member_private_details('dddddddd-0000-0000-0000-000000000000')), NULL,
  'a member does not see officer notes about themselves');
SELECT is((SELECT notes FROM public.my_member_profile('dddddddd-0000-0000-0000-000000000000')), NULL,
  'nor through my_member_profile');

SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.member_private_details('dddddddd-0000-0000-0000-000000000000')), 6::bigint,
  'an officer gets private details for every roster row');
SELECT is((SELECT notes FROM public.member_private_details('dddddddd-0000-0000-0000-000000000000', ARRAY['d2000000-0000-0000-0000-000000000004'::uuid])),
  'Officer note about M', 'an officer sees officer notes');

SELECT set_config('request.jwt.claims', '{"sub":"e0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.member_private_details('dddddddd-0000-0000-0000-000000000000')), 0::bigint,
  'another chapter''s owner gets nothing');

SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.member_private_details('dddddddd-0000-0000-0000-000000000000')), 0::bigint,
  'a removed member gets nothing, not even their own row');

-- A member can still save their own profile.
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000005","role":"authenticated"}', true);
SELECT lives_ok($$UPDATE member_profiles SET phone = '555-1111', bio = 'Hi' WHERE user_id = 'd0000000-0000-0000-0000-000000000005'$$,
  'a member still updates their own phone and bio');

-- ── Item 11: health score history ────────────────────────────
SELECT is((SELECT composite_score FROM org_health_scores WHERE org_id = 'dddddddd-0000-0000-0000-000000000000'), 70,
  'a member reads the health score');
SELECT throws_ok($$UPDATE org_health_scores SET composite_score = 100 WHERE org_id = 'dddddddd-0000-0000-0000-000000000000'$$,
  '42501', NULL, 'a member cannot change the health score');
SELECT throws_ok($$INSERT INTO org_health_scores (org_id, period) VALUES ('dddddddd-0000-0000-0000-000000000000', 'fake')$$,
  '42501', NULL, 'a member cannot add health score history');
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT throws_ok($$DELETE FROM org_health_scores WHERE org_id = 'dddddddd-0000-0000-0000-000000000000'$$,
  '42501', NULL, 'not even the owner writes it from the browser');

-- ── Home trends (migration 217) ──────────────────────────────
SELECT is(
  (SELECT sum((w->>'photos')::int) FROM jsonb_array_elements(public.home_trends('dddddddd-0000-0000-0000-000000000000')->'engagement') w),
  450::bigint, 'home trends count every photo, past the old 400 row limit');

-- ── Items 9 and 4: roster import ─────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.import_roster('dddddddd-0000-0000-0000-000000000000', '[{"full_name":"X","email":"x@test.local"}]'::jsonb, true)$$,
  '42501', NULL, 'a general member cannot import');

SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
-- 148 real-looking rows: 140 new people, 3 repeats inside the file, 2 without email,
-- 1 already on the roster, 1 removed member, 1 with odd characters and a role column.
CREATE TEMP TABLE t_import AS
SELECT jsonb_agg(r ORDER BY ord) AS rows FROM (
  SELECT g AS ord, jsonb_build_object('full_name', 'Pledge ' || g, 'email', 'pledge' || g || '@tamu.test', 'role', 'president', 'class_year', 'Fall 2026') AS r
  FROM generate_series(1, 140) g
  UNION ALL SELECT 141, jsonb_build_object('full_name', 'Pledge 1 again', 'email', ' PLEDGE1@tamu.test ')
  UNION ALL SELECT 142, jsonb_build_object('full_name', 'Pledge 2 again', 'email', 'pledge2@TAMU.test')
  UNION ALL SELECT 143, jsonb_build_object('full_name', 'Pledge 3 again', 'email', 'pledge3@tamu.test')
  UNION ALL SELECT 144, jsonb_build_object('full_name', 'No Email One', 'email', '')
  UNION ALL SELECT 145, jsonb_build_object('full_name', 'No Email Two')
  UNION ALL SELECT 146, jsonb_build_object('full_name', 'Member M', 'email', 'member@test.local')
  UNION ALL SELECT 147, jsonb_build_object('full_name', 'Removed R', 'email', 'removed@test.local')
  UNION ALL SELECT 148, jsonb_build_object('full_name', E'Jos\u00e9 \t O''Brien-\u00c5berg', 'email', 'jose@tamu.test', 'status', 'officer')
) x;

SELECT is((SELECT jsonb_array_length(rows) FROM t_import), 148, 'the import file has 148 rows');
SELECT is(
  (SELECT public.import_roster('dddddddd-0000-0000-0000-000000000000', rows, false)->'counts' FROM t_import),
  '{"add": 141, "skip_on_roster": 1, "skip_removed": 1, "skip_missing_email": 2, "skip_duplicate_in_file": 3}'::jsonb,
  'the preview shows exactly what will happen');
SELECT is((SELECT count(*) FROM member_profiles WHERE org_id = 'dddddddd-0000-0000-0000-000000000000'), 6::bigint,
  'the preview saves nothing');

CREATE TEMP TABLE t_batch AS
SELECT (public.import_roster('dddddddd-0000-0000-0000-000000000000', rows, true)->>'batch_id')::uuid AS id FROM t_import;
SELECT is((SELECT count(*) FROM member_profiles WHERE org_id = 'dddddddd-0000-0000-0000-000000000000'), 147::bigint,
  'saving adds the 141 people');
SELECT is((SELECT count(*) FROM member_profiles WHERE org_id = 'dddddddd-0000-0000-0000-000000000000' AND email LIKE '%@tamu.test' AND role <> 'general_member'), 0::bigint,
  'every imported person is a general member, whatever the file said');
SELECT is((SELECT count(*) FROM member_profiles WHERE org_id = 'dddddddd-0000-0000-0000-000000000000' AND email LIKE '%@tamu.test' AND membership_status::text <> 'active'), 0::bigint,
  'and has an active roster entry, whatever the file said');
SELECT is((SELECT count(*) FROM member_profiles WHERE email LIKE '%@import.local'), 0::bigint,
  'no placeholder emails are made up');
SELECT is((SELECT full_name FROM member_profiles WHERE email = 'jose@tamu.test'), E'Jos\u00e9 O''Brien-\u00c5berg',
  'odd characters are kept, hidden ones are cleaned');
SELECT is((SELECT membership_status::text FROM member_profiles WHERE id = 'd2000000-0000-0000-0000-000000000008'), 'removed',
  'a removed member is not brought back by an import');
SELECT is((SELECT count(*) FROM org_members WHERE org_id = 'dddddddd-0000-0000-0000-000000000000'), 7::bigint,
  'an import gives nobody an account role');
SELECT is(
  (SELECT public.import_roster('dddddddd-0000-0000-0000-000000000000', rows, true)->'counts'->>'add' FROM t_import),
  NULL, 'importing the same file twice adds nobody');

SELECT is((SELECT (public.undo_roster_import(id)->>'undone')::int FROM t_batch), 141, 'undo takes the 141 back off');
SELECT is((SELECT count(*) FROM member_profiles WHERE org_id = 'dddddddd-0000-0000-0000-000000000000' AND membership_status::text <> 'removed'), 5::bigint,
  'the roster is back to where it was, and nothing was deleted');
SELECT throws_ok($$SELECT public.undo_roster_import((SELECT id FROM t_batch))$$, '22023', NULL, 'an import is undone only once');
SELECT is(
  (SELECT public.import_roster('dddddddd-0000-0000-0000-000000000000', rows, true)->'counts'->>'restore' FROM t_import),
  '141', 'importing again after an undo brings the same rows back');

-- ── Item 1: join night ───────────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.create_join_link('dddddddd-0000-0000-0000-000000000000', 6, NULL)$$, '42501', NULL,
  'a general member cannot start join night');
SELECT is((SELECT count(*) FROM org_join_links), 0::bigint, 'and cannot list join links');

SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
CREATE TEMP TABLE t_link AS SELECT * FROM public.create_join_link('dddddddd-0000-0000-0000-000000000000', 6, 'Chapter');

-- Matched by email: in straight away, as a general member, taking over the imported row.
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000006","role":"authenticated"}', true);
SELECT is((SELECT public.join_org_by_link((SELECT token FROM t_link))->>'outcome'), 'joined', 'a roster match joins at once');
SELECT is((SELECT role || '/' || status::text FROM org_members WHERE user_id = 'd0000000-0000-0000-0000-000000000006'), 'general_member/active',
  'as an active general member');
SELECT is((SELECT user_id FROM member_profiles WHERE id = 'd2000000-0000-0000-0000-000000000006'), 'd0000000-0000-0000-0000-000000000006'::uuid,
  'taking over their imported roster entry');
SELECT is((SELECT public.join_org_by_link((SELECT token FROM t_link))->>'outcome'), 'already_member', 'scanning twice is harmless');

-- No match: an officer is asked.
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000007","role":"authenticated"}', true);
SELECT is((SELECT public.join_org_by_link((SELECT token FROM t_link))->>'outcome'), 'pending', 'someone not on the roster waits');
SELECT is((SELECT count(*) FROM org_members WHERE user_id = 'd0000000-0000-0000-0000-000000000007'), 0::bigint, 'and is not a member yet');
SELECT is((SELECT count(*) FROM org_join_requests WHERE user_id = 'd0000000-0000-0000-0000-000000000007'), 1::bigint, 'they can see their own request');

-- A removed member cannot rejoin through join night.
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.join_org_by_link((SELECT token FROM t_link))$$, 'P0001', 'membership_removed',
  'a removed member cannot rejoin through join night');

-- Officer approves.
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.decide_join_request((SELECT id FROM org_join_requests WHERE user_id = 'd0000000-0000-0000-0000-000000000007'), true, NULL)$$,
  '42501', NULL, 'a general member cannot approve people');
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM notifications WHERE type = 'general' AND title = 'Someone asked to join') >= 0, true, 'officers were told (rows checked below as postgres)');
SELECT lives_ok($$SELECT public.decide_join_request((SELECT id FROM org_join_requests WHERE user_id = 'd0000000-0000-0000-0000-000000000007'), true, NULL)$$,
  'a roster officer approves them');
SELECT is((SELECT role FROM org_members WHERE user_id = 'd0000000-0000-0000-0000-000000000007'), 'general_member', 'as a general member');
SELECT throws_ok($$SELECT public.decide_join_request((SELECT id FROM org_join_requests WHERE user_id = 'd0000000-0000-0000-0000-000000000007'), false, NULL)$$,
  'P0001', 'request_already_decided', 'a request is decided once');

-- The off switch and the expiry.
SELECT lives_ok($$SELECT public.disable_join_link((SELECT id FROM t_link))$$, 'an officer turns the code off');
SELECT set_config('request.jwt.claims', '{"sub":"e0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.join_org_by_link((SELECT token FROM t_link))$$, 'P0001', 'join_link_off', 'a code that is off does not work');
RESET ROLE;
UPDATE org_join_links SET disabled_at = NULL, expires_at = now() - interval '1 minute';
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.join_org_by_link((SELECT token FROM t_link))$$, 'P0001', 'join_link_expired', 'an expired code does not work');
SELECT is((SELECT state FROM public.join_link_preview((SELECT token FROM t_link))), 'expired', 'the preview says it expired');

-- ── Item 2: officer invites ──────────────────────────────────
RESET ROLE;
INSERT INTO org_positions (id, org_id, key, title) VALUES
  ('d5000000-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000000', 'social_chair', 'Social Chair')
ON CONFLICT (org_id, key) DO NOTHING;
SET LOCAL ROLE authenticated;

SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.create_officer_invite('dddddddd-0000-0000-0000-000000000000', (SELECT id FROM org_positions WHERE org_id = 'dddddddd-0000-0000-0000-000000000000' AND key = 'social_chair'), 'other@test.local', 7)$$,
  '42501', NULL, 'only the president or an owner gives seats');

SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
CREATE TEMP TABLE t_inv AS SELECT public.create_officer_invite('dddddddd-0000-0000-0000-000000000000',
  (SELECT id FROM org_positions WHERE org_id = 'dddddddd-0000-0000-0000-000000000000' AND key = 'social_chair'), 'Other@Test.local', 7) AS j;
SELECT throws_ok($$SELECT token_hash FROM org_officer_invites$$, '42501', NULL, 'the stored secret is not readable from the browser');
SELECT throws_ok($$SELECT public.create_officer_invite('dddddddd-0000-0000-0000-000000000000', (SELECT id FROM org_positions WHERE org_id = 'dddddddd-0000-0000-0000-000000000000' AND key = 'owner'), 'x@test.local', 7)$$,
  '42501', NULL, 'a president cannot invite someone to be an owner');

SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.accept_officer_invite((SELECT j->>'token' FROM t_inv))$$, 'P0001', 'invite_wrong_account',
  'the invite only works for the invited email');
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000005","role":"authenticated"}', true);
SELECT lives_ok($$SELECT public.accept_officer_invite((SELECT j->>'token' FROM t_inv))$$, 'the invited person accepts');
SELECT is((SELECT role FROM org_members WHERE user_id = 'd0000000-0000-0000-0000-000000000005' AND org_id = 'dddddddd-0000-0000-0000-000000000000'),
  'social_chair', 'and holds that seat');
SELECT is(public.is_org_officer('dddddddd-0000-0000-0000-000000000000'), true, 'with officer access');
SELECT throws_ok($$SELECT public.accept_officer_invite((SELECT j->>'token' FROM t_inv))$$, 'P0001', 'invite_used', 'the invite works once');

-- ── Item 3: handoff night ────────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.schedule_seat_handoff('dddddddd-0000-0000-0000-000000000000', (SELECT id FROM org_positions WHERE org_id = 'dddddddd-0000-0000-0000-000000000000' AND key = 'treasurer'), 'd0000000-0000-0000-0000-000000000004', current_date, NULL)$$,
  '42501', NULL, 'a general member cannot hand off a seat');

RESET ROLE;
INSERT INTO tasks (id, org_id, title, status, assigned_position, assigned_to) VALUES
  ('d6000000-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000000', 'Close the books', 'todo', 'treasurer', 'd0000000-0000-0000-0000-000000000003'),
  ('d6000000-0000-0000-0000-000000000002', 'dddddddd-0000-0000-0000-000000000000', 'Old done task', 'done', 'treasurer', 'd0000000-0000-0000-0000-000000000003');
SET LOCAL ROLE authenticated;

SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT (public.schedule_seat_handoff('dddddddd-0000-0000-0000-000000000000',
  (SELECT id FROM org_positions WHERE org_id = 'dddddddd-0000-0000-0000-000000000000' AND key = 'treasurer'),
  'd0000000-0000-0000-0000-000000000004', public.org_today('dddddddd-0000-0000-0000-000000000000'), NULL))->>'ran'), 'true',
  'a handoff dated today runs at once');
SELECT is((SELECT role FROM org_members WHERE user_id = 'd0000000-0000-0000-0000-000000000004' AND org_id = 'dddddddd-0000-0000-0000-000000000000'), 'treasurer',
  'the new officer holds the seat');
SELECT is((SELECT role FROM org_members WHERE user_id = 'd0000000-0000-0000-0000-000000000003'), 'general_member',
  'the old officer is a general member again');
SELECT is((SELECT assigned_to FROM tasks WHERE id = 'd6000000-0000-0000-0000-000000000001'), 'd0000000-0000-0000-0000-000000000004'::uuid,
  'the open task moved to the new officer');
SELECT is((SELECT assigned_to FROM tasks WHERE id = 'd6000000-0000-0000-0000-000000000002'), 'd0000000-0000-0000-0000-000000000003'::uuid,
  'finished tasks stay where they were');
SELECT is((SELECT count(*) FROM transition_binders WHERE org_id = 'dddddddd-0000-0000-0000-000000000000' AND role = 'treasurer'), 1::bigint,
  'the seat has an officer binder for the new officer');

SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is(public.is_org_officer('dddddddd-0000-0000-0000-000000000000'), false, 'the old officer lost officer access');
SELECT throws_ok($$SELECT phone FROM member_profiles$$, '42501', NULL, 'and can no longer read private details from the table');
SELECT is((SELECT count(*) FROM public.member_private_details('dddddddd-0000-0000-0000-000000000000')), 1::bigint,
  'or through member_private_details, beyond their own row');

-- A future handoff waits for its date.
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT (public.schedule_seat_handoff('dddddddd-0000-0000-0000-000000000000',
  (SELECT id FROM org_positions WHERE org_id = 'dddddddd-0000-0000-0000-000000000000' AND key = 'president'),
  'd0000000-0000-0000-0000-000000000009', public.org_today('dddddddd-0000-0000-0000-000000000000') + 7, NULL))->>'ran'), 'false',
  'a handoff dated next week waits');
SELECT is((SELECT role FROM org_members WHERE user_id = 'd0000000-0000-0000-0000-000000000002'), 'president', 'the current president keeps the seat until then');
SELECT is(public.run_due_seat_handoffs('dddddddd-0000-0000-0000-000000000000'), 0, 'nothing is due yet');
RESET ROLE;
UPDATE org_seat_handoffs SET effective_on = effective_on - 7 WHERE status = 'scheduled';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is(public.run_due_seat_handoffs('dddddddd-0000-0000-0000-000000000000'), 1, 'once the date comes, opening Home runs it');
SELECT is((SELECT role FROM org_members WHERE user_id = 'd0000000-0000-0000-0000-000000000009'), 'president', 'the next president holds the seat');
SELECT is((SELECT role FROM org_members WHERE user_id = 'd0000000-0000-0000-0000-000000000002'), 'general_member', 'and the old president does not');

-- ── Item 5: leaving cleanly ──────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000006","role":"authenticated"}', true);
SELECT is(public.request_account_action('delete_account', 'Graduating'), 1, 'a member asks to delete their account');
SELECT is(public.request_account_action('delete_account', NULL), 0, 'asking twice does not make a second request');
SELECT is((SELECT count(*) FROM member_profiles WHERE user_id = 'd0000000-0000-0000-0000-000000000006'), 1::bigint, 'nothing is deleted automatically');

SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM account_requests), 0::bigint, 'another member cannot see the request');
SELECT throws_ok($$SELECT public.handle_account_request((SELECT id FROM account_requests LIMIT 1), 'done', NULL)$$, '42501', NULL,
  'and cannot handle it');

SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM account_requests WHERE kind = 'delete_account' AND status = 'open'), 1::bigint, 'the owner sees it');
SELECT lives_ok($$SELECT public.handle_account_request((SELECT id FROM account_requests WHERE status = 'open' LIMIT 1), 'done', 'Handled by hand')$$,
  'the owner marks it handled');

RESET ROLE;
SELECT is((SELECT count(*) FROM notifications WHERE user_id = 'd0000000-0000-0000-0000-000000000001' AND title = 'A member asked to delete their account'), 1::bigint,
  'the owner was told in the app');
SELECT is((SELECT count(*) FROM notifications WHERE title = 'Someone asked to join' AND org_id = 'dddddddd-0000-0000-0000-000000000000'), 2::bigint,
  'join night told the roster officers (president and owner) in the app');

-- ── Done when: 148 people join in one evening without officer help ──
-- The 141 imported people plus 7 newcomers who are on the roster under
-- their own email scan the same code.
RESET ROLE;
INSERT INTO auth.users (id, email, email_confirmed_at)
SELECT ('f0000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'pledge' || g || '@tamu.test', now()
FROM generate_series(1, 140) g;
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('f0000000-0000-0000-0000-000000000141', 'jose@tamu.test', now());
INSERT INTO auth.users (id, email, email_confirmed_at)
SELECT ('f0000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'late' || g || '@tamu.test', now()
FROM generate_series(142, 148) g;
INSERT INTO member_profiles (org_id, full_name, email)
SELECT 'dddddddd-0000-0000-0000-000000000000', 'Late ' || g, 'late' || g || '@tamu.test'
FROM generate_series(142, 148) g;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000009","role":"authenticated"}', true);
CREATE TEMP TABLE t_night AS SELECT * FROM public.create_join_link('dddddddd-0000-0000-0000-000000000000', 6, 'Big night');
CREATE TEMP TABLE t_outcomes (outcome text);
DO $$
DECLARE g int;
BEGIN
  FOR g IN 1..148 LOOP
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', 'f0000000-0000-0000-0000-' || lpad(g::text, 12, '0'), 'role', 'authenticated')::text, true);
    INSERT INTO t_outcomes SELECT public.join_org_by_link((SELECT token FROM t_night))->>'outcome';
  END LOOP;
END $$;
SELECT is((SELECT count(*) FROM t_outcomes WHERE outcome = 'joined'), 148::bigint, '148 people join with no officer step');
RESET ROLE;
SELECT is((SELECT count(*) FROM org_members WHERE org_id = 'dddddddd-0000-0000-0000-000000000000' AND user_id::text LIKE 'f0000000%' AND role = 'general_member' AND status = 'active'), 148::bigint,
  'all 148 are active general members');
SELECT is((SELECT count(*) FROM member_profiles WHERE org_id = 'dddddddd-0000-0000-0000-000000000000' AND user_id::text LIKE 'f0000000%'), 148::bigint,
  'each took over exactly one roster entry, with no duplicates');
SELECT is((SELECT joined_count FROM org_join_links WHERE id = (SELECT id FROM t_night)), 148, 'the screen counts 148 joined');

-- ── Review follow-ups ────────────────────────────────────────
-- Handing the owner seat to the president makes them the owner; the chapter
-- always keeps one.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT (public.schedule_seat_handoff('dddddddd-0000-0000-0000-000000000000',
  (SELECT id FROM org_positions WHERE org_id = 'dddddddd-0000-0000-0000-000000000000' AND key = 'owner'),
  'd0000000-0000-0000-0000-000000000009', public.org_today('dddddddd-0000-0000-0000-000000000000'), NULL))->'result'->>'given_as'), 'role',
  'the owner seat handed to the president makes them owner');
RESET ROLE;
SELECT is((SELECT role FROM org_members WHERE user_id = 'd0000000-0000-0000-0000-000000000009'), 'owner', 'the president is now the owner');
SELECT is((SELECT count(*) FROM org_members WHERE org_id = 'dddddddd-0000-0000-0000-000000000000' AND role = 'owner' AND status = 'active'), 1::bigint,
  'the chapter still has exactly one owner');

-- An invite sent by someone who no longer leads the chapter stops working.
INSERT INTO org_officer_invites (org_id, position_id, email, token_hash, expires_at, created_by)
VALUES ('dddddddd-0000-0000-0000-000000000000',
        (SELECT id FROM org_positions WHERE org_id = 'dddddddd-0000-0000-0000-000000000000' AND key = 'social_chair'),
        'late142@tamu.test', encode(extensions.digest('stale-token', 'sha256'), 'hex'), now() + interval '1 day',
        'd0000000-0000-0000-0000-000000000002');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"f0000000-0000-0000-0000-000000000142","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.accept_officer_invite('stale-token')$$, 'P0001', 'invite_revoked',
  'an invite from a former president does not work');

-- A row an officer removed by hand after an undo is not brought back by a re-import.
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000009","role":"authenticated"}', true);
CREATE TEMP TABLE t_b2 AS SELECT (public.import_roster('dddddddd-0000-0000-0000-000000000000',
  '[{"full_name":"Hand Removed","email":"hand@tamu.test"}]'::jsonb, true)->>'batch_id')::uuid AS id;
SELECT is((SELECT (public.undo_roster_import(id)->>'undone')::int FROM t_b2), 1, 'the small import is undone');
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
-- Inside one test transaction every write has the same time, so the undo is
-- moved two hours back to stand for an officer's edit made later.
UPDATE roster_import_batches SET undone_at = undone_at - interval '2 hours' WHERE id = (SELECT id FROM t_b2);
UPDATE member_profiles SET notes = 'removed by hand' WHERE email = 'hand@tamu.test';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000009","role":"authenticated"}', true);
SELECT is((SELECT public.import_roster('dddddddd-0000-0000-0000-000000000000', '[{"full_name":"Hand Removed","email":"hand@tamu.test"}]'::jsonb, false)->'rows'->0->>'outcome'),
  'skip_removed', 'a row changed by hand after the undo is not brought back');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
