BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) VALUES
  ('b0000000-0000-0000-0000-000000000001', 'p03-president@test.local'),
  ('b0000000-0000-0000-0000-000000000002', 'p03-member@test.local'),
  ('b0000000-0000-0000-0000-000000000003', 'p03-advisor@test.local'),
  ('b0000000-0000-0000-0000-000000000004', 'p03-invite@test.local'),
  ('b0000000-0000-0000-0000-000000000005', 'p03-tryouts@test.local'),
  ('b0000000-0000-0000-0000-000000000006', 'p03-vp@test.local'),
  ('b0000000-0000-0000-0000-000000000007', 'p03-secretary@test.local');
INSERT INTO organizations (id, name, type, invite_code, settings) VALUES
  ('bb000000-0000-0000-0000-000000000001', 'Permissions one', 'fraternity', 'P03ONE23', '{"reimbursement_exec_threshold":250}'),
  ('bb000000-0000-0000-0000-000000000002', 'Permissions two', 'fraternity', 'P03TWO23', '{}');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('bb000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'president', 'active'),
  ('bb000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('bb000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000003', 'advisor', 'advisor'),
  ('bb000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000004', 'general_member', 'pending_invite'),
  ('bb000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000005', 'tryout_coordinator', 'active'),
  ('bb000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000006', 'vice_president', 'active'),
  ('bb000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000007', 'secretary', 'active');

INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('b2000000-0000-0000-0000-000000000001', 'bb000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'President', 'p03-president@test.local'),
  ('b2000000-0000-0000-0000-000000000002', 'bb000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'Member', 'p03-member@test.local'),
  ('b2000000-0000-0000-0000-000000000004', 'bb000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000004', 'Invited', 'p03-invite@test.local');

INSERT INTO payment_items (id, org_id, title, amount) VALUES
  ('b5000000-0000-0000-0000-000000000001', 'bb000000-0000-0000-0000-000000000001', 'Dues', 100);
INSERT INTO payments (org_id, member_id, payment_item_id, amount) VALUES
  ('bb000000-0000-0000-0000-000000000001', 'b2000000-0000-0000-0000-000000000001', 'b5000000-0000-0000-0000-000000000001', 100);
INSERT INTO events (id, org_id, title, type, starts_at, ends_at) VALUES
  ('b3000000-0000-0000-0000-000000000001', 'bb000000-0000-0000-0000-000000000001', 'Event one', 'mixer', now() - interval '4 hours', now() - interval '2 hours'),
  ('b3000000-0000-0000-0000-000000000002', 'bb000000-0000-0000-0000-000000000001', 'Event two', 'mixer', now(), NULL);

UPDATE events SET status = 'draft' WHERE id = 'b3000000-0000-0000-0000-000000000002';
INSERT INTO events (id, org_id, title, type, starts_at) VALUES
  ('b3000000-0000-0000-0000-000000000003', 'bb000000-0000-0000-0000-000000000002', 'Other chapter event', 'mixer', now());
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('bb000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'general_member', 'active');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT lives_ok($$
  SELECT public.save_org_position('bb000000-0000-0000-0000-000000000001', NULL, 'team_tasks', 'Team Tasks', NULL, false, ARRAY['manage_tasks'])
$$, 'president can create a seat');
SELECT throws_ok($$
  SELECT public.save_org_position('bb000000-0000-0000-0000-000000000001', NULL, 'new_owner', 'Owner', NULL, false, ARRAY[]::text[])
$$, '22023', NULL, 'president cannot create an owner');
SELECT throws_ok($$
  SELECT public.save_org_position('bb000000-0000-0000-0000-000000000001', NULL, 'finance', 'Finance team', NULL, false, ARRAY['view_payments'])
$$, '42501', NULL, 'private finance access is role-only');
SELECT throws_ok($$
  INSERT INTO public.org_positions (org_id, key, title)
  VALUES ('bb000000-0000-0000-0000-000000000001','direct','Direct')
$$, '42501', NULL, 'even a president must use the checked write');

SELECT throws_ok($$
  SELECT public.change_org_position_holder('bb000000-0000-0000-0000-000000000001',
    (SELECT id FROM org_positions WHERE org_id = 'bb000000-0000-0000-0000-000000000001' AND key = 'house_manager'),
    'b2000000-0000-0000-0000-000000000001', NULL, false)
$$, '42501', NULL, 'president cannot assign a seat to themselves');
SELECT throws_ok($$
  SELECT public.change_org_position_holder('bb000000-0000-0000-0000-000000000001',
    (SELECT id FROM org_positions WHERE org_id = 'bb000000-0000-0000-0000-000000000001' AND key = 'house_manager'),
    'b2000000-0000-0000-0000-000000000004', NULL, false)
$$, '22023', NULL, 'a pending invite cannot hold a seat');
SELECT lives_ok($$
  SELECT public.change_org_position_holder('bb000000-0000-0000-0000-000000000001',
    (SELECT id FROM org_positions WHERE org_id = 'bb000000-0000-0000-0000-000000000001' AND key = 'house_manager'),
    'b2000000-0000-0000-0000-000000000002', NULL, false)
$$, 'president can fill House Manager');
SELECT lives_ok($$
  SELECT public.change_org_position_holder('bb000000-0000-0000-0000-000000000001',
    (SELECT id FROM org_positions WHERE org_id = 'bb000000-0000-0000-0000-000000000001' AND key = 'external_vice_president'),
    'b2000000-0000-0000-0000-000000000002', NULL, false)
$$, 'president can give the same person a second seat');
SELECT throws_ok($$
  SELECT public.set_event_access('b3000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000002', 'scan_tickets', true)
$$, 'P0002', 'Event not found.', 'foreign events return the same error as missing events');
SELECT lives_ok($$
  SELECT public.set_event_access('b3000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'manage_guest_lists', true)
$$, 'president can give door access to the second event');
SELECT throws_ok($$
  INSERT INTO activity_events (org_id, actor_id, entity_type, entity_id, action, summary)
  VALUES ('bb000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001',
    'event', 'b3000000-0000-0000-0000-000000000002', 'access_granted', 'An unaudited grant')
$$, '42501', NULL, 'direct writes cannot forge a grant audit entry');
SELECT lives_ok($$
  SELECT public.set_event_access('b3000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'scan_tickets', true)
$$, 'president can grant a member event staffing access');
SELECT is(
  (SELECT expires_at FROM event_access_grants WHERE event_id = 'b3000000-0000-0000-0000-000000000001'),
  now() + interval '4 hours', 'the grant is valid for six hours after the event ends');

SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT ok(public.has_permission('bb000000-0000-0000-0000-000000000001','manage_housing'), 'first seat contributes its permissions');
SELECT ok(public.has_permission('bb000000-0000-0000-0000-000000000001','manage_philanthropy'), 'second seat contributes its permissions');
SELECT ok(public.has_permission('bb000000-0000-0000-0000-000000000001','view_roster'), 'the role still contributes its permissions');
SELECT isnt(public.has_permission('bb000000-0000-0000-0000-000000000002','manage_housing'), true, 'a seat cannot cross organizations');
SELECT lives_ok($$
  INSERT INTO public.housing_rooms(org_id, room_number) VALUES ('bb000000-0000-0000-0000-000000000001', '101')
$$, 'House Manager can add a room directly');
SELECT is((SELECT count(*) FROM public.payments), 0::bigint, 'House Manager cannot see another member’s dues');
SELECT ok(public.has_event_permission('b3000000-0000-0000-0000-000000000001','scan_tickets'), 'event staff has its assigned capability');
SELECT isnt(public.has_event_permission('b3000000-0000-0000-0000-000000000002','scan_tickets'), true, 'event access cannot cross events');
SELECT isnt(public.has_event_permission('b3000000-0000-0000-0000-000000000001','manage_incidents'), true, 'event access does not add another permission');

SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT ok(public.has_permission('bb000000-0000-0000-0000-000000000001','manage_org_settings'), 'Advisor keeps settings access');
SELECT throws_ok($$
  UPDATE org_members SET role = 'president'
  WHERE org_id = 'bb000000-0000-0000-0000-000000000001' AND user_id = 'b0000000-0000-0000-0000-000000000002'
$$, '42501', NULL, 'Advisor cannot bypass the seat restrictions by appointing a president directly');
SELECT throws_ok($$
  UPDATE org_members SET role = 'treasurer'
  WHERE org_id = 'bb000000-0000-0000-0000-000000000001' AND user_id = 'b0000000-0000-0000-0000-000000000002'
$$, '42501', NULL, 'Advisor cannot assign the sensitive Treasurer role directly');
SELECT throws_ok($$
  UPDATE org_members SET role = 'treasurer', status = 'inactive'
  WHERE org_id = 'bb000000-0000-0000-0000-000000000001' AND user_id = 'b0000000-0000-0000-0000-000000000002'
$$, '42501', NULL, 'Advisor cannot assign role permissions through inactive membership');
SELECT throws_ok($$
  UPDATE org_members SET role = 'treasurer', status = 'alumni'
  WHERE org_id = 'bb000000-0000-0000-0000-000000000001' AND user_id = 'b0000000-0000-0000-0000-000000000002'
$$, '42501', NULL, 'Advisor cannot assign role permissions through alumni membership');
SELECT lives_ok($$
  SELECT public.change_org_position_holder('bb000000-0000-0000-0000-000000000001',
    (SELECT id FROM org_positions WHERE org_id = 'bb000000-0000-0000-0000-000000000001' AND key = 'team_tasks'),
    'b2000000-0000-0000-0000-000000000002', NULL, false)
$$, 'Advisor can fill ordinary seats');
SELECT throws_ok($$
  SELECT public.change_org_position_holder('bb000000-0000-0000-0000-000000000001',
    (SELECT id FROM org_positions WHERE org_id = 'bb000000-0000-0000-0000-000000000001' AND key = 'internal_vice_president'),
    'b2000000-0000-0000-0000-000000000002', NULL, false)
$$, '42501', NULL, 'Advisor cannot seat a vice president');

SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT isnt(public.has_permission('bb000000-0000-0000-0000-000000000001','view_roster'), true, 'an invited member has no access');
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000005","role":"authenticated"}', true);
SELECT lives_ok($$
  INSERT INTO sports_tryouts (org_id, candidate_name) VALUES ('bb000000-0000-0000-0000-000000000001', 'Candidate')
$$, 'Tryout Coordinator can add a candidate directly');
SELECT is((SELECT count(*) FROM events WHERE id = 'b3000000-0000-0000-0000-000000000002'), 0::bigint,
  'Tryout Coordinator cannot see a private draft');
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000006","role":"authenticated"}', true);
UPDATE organizations SET contact_email = 'p03-vp@test.local' WHERE id = 'bb000000-0000-0000-0000-000000000001';
SELECT is((SELECT contact_email FROM organizations WHERE id = 'bb000000-0000-0000-0000-000000000001'), 'p03-vp@test.local', 'Vice President can change chapter settings');
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000007","role":"authenticated"}', true);
UPDATE organizations SET contact_email = 'p03-secretary@test.local' WHERE id = 'bb000000-0000-0000-0000-000000000001';
SELECT is((SELECT contact_email FROM organizations WHERE id = 'bb000000-0000-0000-0000-000000000001'), 'p03-vp@test.local', 'Secretary cannot change chapter settings');

SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT lives_ok($$
  SELECT public.change_org_position_holder('bb000000-0000-0000-0000-000000000001', NULL, NULL,
    (SELECT h.id FROM org_position_holders h JOIN org_positions p ON p.id = h.position_id
     WHERE h.org_id = 'bb000000-0000-0000-0000-000000000001' AND p.key = 'external_vice_president'), false)
$$, 'president can end the second seat');
SELECT is((SELECT count(*) FROM activity_events WHERE org_id = 'bb000000-0000-0000-0000-000000000001'
  AND entity_type = 'position' AND action = 'term_ended'), 1::bigint, 'ending the seat is audited');

-- A trusted role sync and event edit should leave the manual terms intact,
-- and moving an event earlier must not leave a grant live after its new cutoff.
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
UPDATE org_members SET role = 'pr_chair' WHERE org_id = 'bb000000-0000-0000-0000-000000000001' AND user_id = 'b0000000-0000-0000-0000-000000000002';
UPDATE events SET starts_at = now() - interval '8 hours', ends_at = now() - interval '7 hours'
WHERE id = 'b3000000-0000-0000-0000-000000000001';
UPDATE events SET org_id = 'bb000000-0000-0000-0000-000000000002'
WHERE id = 'b3000000-0000-0000-0000-000000000002';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT ok(public.has_permission('bb000000-0000-0000-0000-000000000001','manage_housing'), 'a role change does not end a manual term');
SELECT isnt(public.has_permission('bb000000-0000-0000-0000-000000000001','manage_alumni'), true, 'ended seat no longer grants access');
SELECT isnt(public.has_event_permission('b3000000-0000-0000-0000-000000000002','manage_guest_lists'), true,
  'a grant cannot follow an event into a different organization');
-- Restore the plain membership so scan access can only come from the event.
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
UPDATE org_members SET role = 'general_member' WHERE org_id = 'bb000000-0000-0000-0000-000000000001' AND user_id = 'b0000000-0000-0000-0000-000000000002';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT isnt(public.has_event_permission('b3000000-0000-0000-0000-000000000001','scan_tickets'), true, 'event grant expires after the cutoff');
UPDATE org_members SET status = 'removed' WHERE org_id = 'bb000000-0000-0000-0000-000000000001' AND user_id = 'b0000000-0000-0000-0000-000000000002';
SELECT isnt(public.has_permission('bb000000-0000-0000-0000-000000000001','manage_housing'), true, 'a removed member loses manual seat access');
RESET ROLE;
SELECT is((SELECT count(*) FROM org_position_holders WHERE org_id = 'bb000000-0000-0000-0000-000000000001'
  AND user_id = 'b0000000-0000-0000-0000-000000000002' AND source = 'manual' AND ends_on IS NULL), 2::bigint,
  'role sync leaves manual rows in place');
SELECT set_config('request.jwt.claims', '{}', true);
INSERT INTO platform_impersonation_sessions (admin_user_id, org_id, membership_id, created_membership, expires_at)
SELECT user_id, org_id, id, true, now() - interval '1 hour'
FROM org_members WHERE org_id = 'bb000000-0000-0000-0000-000000000001' AND user_id = 'b0000000-0000-0000-0000-000000000003';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT isnt(public.has_permission('bb000000-0000-0000-0000-000000000001','manage_org_settings'), true,
  'expired support access fails without waiting for cleanup');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT isnt(public.has_permission('bb000000-0000-0000-0000-000000000001','manage_housing'), true, 'signed-out calls return false');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
