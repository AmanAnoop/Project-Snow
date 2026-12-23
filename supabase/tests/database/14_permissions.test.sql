-- Agent 14: roster editing and chapter settings follow the shared permission
-- checks, so a seat that holds the permission counts, and roles keep the same
-- access they had.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) VALUES
  ('c1400000-0000-0000-0000-000000000001', 'p14-president@test.local'),
  ('c1400000-0000-0000-0000-000000000002', 'p14-secretary@test.local'),
  ('c1400000-0000-0000-0000-000000000003', 'p14-treasurer@test.local'),
  ('c1400000-0000-0000-0000-000000000004', 'p14-seat@test.local'),
  ('c1400000-0000-0000-0000-000000000005', 'p14-member@test.local'),
  ('c1400000-0000-0000-0000-000000000006', 'p14-suspended@test.local'),
  ('c1400000-0000-0000-0000-000000000007', 'p14-settings-seat@test.local');
INSERT INTO organizations (id, name, type, invite_code, settings) VALUES
  ('c1410000-0000-0000-0000-000000000001', 'Agent 14 permissions', 'fraternity', 'P14PERM23', '{"reimbursement_exec_threshold":250}');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('c1410000-0000-0000-0000-000000000001', 'c1400000-0000-0000-0000-000000000001', 'president', 'active'),
  ('c1410000-0000-0000-0000-000000000001', 'c1400000-0000-0000-0000-000000000002', 'secretary', 'active'),
  ('c1410000-0000-0000-0000-000000000001', 'c1400000-0000-0000-0000-000000000003', 'treasurer', 'active'),
  ('c1410000-0000-0000-0000-000000000001', 'c1400000-0000-0000-0000-000000000004', 'general_member', 'active'),
  ('c1410000-0000-0000-0000-000000000001', 'c1400000-0000-0000-0000-000000000005', 'general_member', 'active'),
  ('c1410000-0000-0000-0000-000000000001', 'c1400000-0000-0000-0000-000000000006', 'secretary', 'suspended'),
  ('c1410000-0000-0000-0000-000000000001', 'c1400000-0000-0000-0000-000000000007', 'general_member', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('c1420000-0000-0000-0000-000000000004', 'c1410000-0000-0000-0000-000000000001', 'c1400000-0000-0000-0000-000000000004', 'Roster Seat', 'p14-seat@test.local'),
  ('c1420000-0000-0000-0000-000000000007', 'c1410000-0000-0000-0000-000000000001', 'c1400000-0000-0000-0000-000000000007', 'Settings Seat', 'p14-settings-seat@test.local');

SET LOCAL ROLE authenticated;

-- The president makes two seats and fills them.
SELECT set_config('request.jwt.claims', '{"sub":"c1400000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT lives_ok($$
  SELECT public.save_org_position('c1410000-0000-0000-0000-000000000001', NULL, 'roster_helper', 'Roster helper', NULL, false, ARRAY['edit_roster'])
$$, 'president makes a roster seat');
SELECT lives_ok($$
  SELECT public.save_org_position('c1410000-0000-0000-0000-000000000001', NULL, 'settings_helper', 'Settings helper', NULL, false, ARRAY['manage_org_settings'])
$$, 'president makes a settings seat');
SELECT lives_ok($$
  SELECT public.change_org_position_holder('c1410000-0000-0000-0000-000000000001',
    (SELECT id FROM org_positions WHERE org_id = 'c1410000-0000-0000-0000-000000000001' AND key = 'roster_helper'),
    'c1420000-0000-0000-0000-000000000004', NULL, false)
$$, 'president fills the roster seat');
SELECT lives_ok($$
  SELECT public.change_org_position_holder('c1410000-0000-0000-0000-000000000001',
    (SELECT id FROM org_positions WHERE org_id = 'c1410000-0000-0000-0000-000000000001' AND key = 'settings_helper'),
    'c1420000-0000-0000-0000-000000000007', NULL, false)
$$, 'president fills the settings seat');
SELECT ok(public.is_roster_editor('c1410000-0000-0000-0000-000000000001'), 'president edits the roster');

-- Roles keep the access they had.
SELECT set_config('request.jwt.claims', '{"sub":"c1400000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT ok(public.is_roster_editor('c1410000-0000-0000-0000-000000000001'), 'secretary still edits the roster');
SELECT lives_ok($$
  SELECT public.import_roster('c1410000-0000-0000-0000-000000000001',
    '[{"full_name":"Preview Person","email":"p14-preview@test.local"}]'::jsonb, false)
$$, 'secretary can preview an import');

SELECT set_config('request.jwt.claims', '{"sub":"c1400000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT ok(NOT public.is_roster_editor('c1410000-0000-0000-0000-000000000001'), 'treasurer does not edit the roster');
SELECT throws_ok($$
  SELECT public.import_roster('c1410000-0000-0000-0000-000000000001',
    '[{"full_name":"Preview Person","email":"p14-preview@test.local"}]'::jsonb, false)
$$, NULL, NULL, 'treasurer cannot import');
SELECT throws_ok($$
  SELECT public.create_join_link('c1410000-0000-0000-0000-000000000001', 6, 'Treasurer link')
$$, NULL, NULL, 'treasurer cannot make a join link');

SELECT set_config('request.jwt.claims', '{"sub":"c1400000-0000-0000-0000-000000000005","role":"authenticated"}', true);
SELECT ok(NOT public.is_roster_editor('c1410000-0000-0000-0000-000000000001'), 'member without a seat does not edit the roster');

SELECT set_config('request.jwt.claims', '{"sub":"c1400000-0000-0000-0000-000000000006","role":"authenticated"}', true);
SELECT ok(NOT public.is_roster_editor('c1410000-0000-0000-0000-000000000001'), 'suspended secretary no longer edits the roster');

-- A seat that holds edit_roster counts.
SELECT set_config('request.jwt.claims', '{"sub":"c1400000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT ok(public.is_roster_editor('c1410000-0000-0000-0000-000000000001'), 'roster seat edits the roster');
SELECT lives_ok($$
  SELECT public.create_join_link('c1410000-0000-0000-0000-000000000001', 6, 'Seat link')
$$, 'roster seat can make a join link');
SELECT is((SELECT count(*)::int FROM org_join_links WHERE org_id = 'c1410000-0000-0000-0000-000000000001'), 1,
  'roster seat reads join links');
SELECT is((public.import_roster('c1410000-0000-0000-0000-000000000001',
    '[{"full_name":"Seat Import","email":"p14-seat-import@test.local"}]'::jsonb, true)->'counts'->>'add')::int, 1,
  'roster seat can import');
SELECT ok(NOT public.has_permission('c1410000-0000-0000-0000-000000000001', 'manage_org_settings'),
  'roster seat does not change settings');
UPDATE organizations SET name = 'Renamed by roster seat'
  WHERE id = 'c1410000-0000-0000-0000-000000000001';
SELECT is((SELECT name FROM organizations WHERE id = 'c1410000-0000-0000-0000-000000000001'),
  'Agent 14 permissions', 'roster seat cannot rename the chapter directly');

-- Settings: the seat counts, and the reimbursement limit stays owner and president only.
SELECT set_config('request.jwt.claims', '{"sub":"c1400000-0000-0000-0000-000000000007","role":"authenticated"}', true);
SELECT ok(public.has_permission('c1410000-0000-0000-0000-000000000001', 'manage_org_settings'),
  'settings seat changes settings');
UPDATE organizations SET name = 'Renamed by settings seat'
  WHERE id = 'c1410000-0000-0000-0000-000000000001';
SELECT is((SELECT name FROM organizations WHERE id = 'c1410000-0000-0000-0000-000000000001'),
  'Renamed by settings seat', 'settings seat can rename the chapter directly');
SELECT throws_ok($$
  UPDATE organizations SET settings = settings || '{"reimbursement_exec_threshold":5000}'::jsonb
  WHERE id = 'c1410000-0000-0000-0000-000000000001'
$$, NULL, NULL, 'settings seat cannot change the reimbursement limit');
SELECT ok(NOT public.is_roster_editor('c1410000-0000-0000-0000-000000000001'), 'settings seat does not edit the roster');

SELECT set_config('request.jwt.claims', '{"sub":"c1400000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT ok(NOT public.has_permission('c1410000-0000-0000-0000-000000000001', 'manage_org_settings'),
  'secretary does not change settings');

SELECT * FROM finish();
ROLLBACK;
