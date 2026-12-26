-- A month stays held while any charge for it remains (migration 296). Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) VALUES ('a2960000-0000-0000-0000-000000000001', 'p296-1@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a296aaaa-0000-0000-0000-000000000000', 'Rent chapter', 'fraternity', 'A296ONE1', 'a296-one');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a296aaaa-0000-0000-0000-000000000000', 'a2960000-0000-0000-0000-000000000001', 'treasurer', 'active');
INSERT INTO member_profiles (id, org_id, full_name, email) VALUES
  ('a2962000-0000-0000-0000-000000000001', 'a296aaaa-0000-0000-0000-000000000000', 'Alex', 'p296-a@test.local'),
  ('a2962000-0000-0000-0000-000000000002', 'a296aaaa-0000-0000-0000-000000000000', 'Blake', 'p296-b@test.local');
INSERT INTO housing_rooms (id, org_id, room_number, monthly_rent) VALUES
  ('a2964000-0000-0000-0000-000000000001', 'a296aaaa-0000-0000-0000-000000000000', '101', 500);
INSERT INTO housing_assignments (id, room_id, member_id, rent_period)
SELECT ('a2966000-0000-0000-0000-00000000000' || g)::uuid, 'a2964000-0000-0000-0000-000000000001', 'a2962000-0000-0000-0000-000000000001', 'monthly' FROM generate_series(1, 3) g;

-- As before 288: March charged in two rooms, then a semester over January to
-- March in a third. The first charge holds each month.
ALTER TABLE payments DISABLE TRIGGER payments_hold_rent_months_insert;
INSERT INTO payments (id, org_id, member_id, amount, housing_assignment_id, rent_period, rent_months, created_at) VALUES
  ('a2967000-0000-0000-0000-000000000001', 'a296aaaa-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000001', 500, 'a2966000-0000-0000-0000-000000000001', '2027-03', NULL, now() - interval '3 days'),
  ('a2967000-0000-0000-0000-000000000002', 'a296aaaa-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000001', 500, 'a2966000-0000-0000-0000-000000000002', '2027-03', NULL, now() - interval '2 days'),
  ('a2967000-0000-0000-0000-000000000003', 'a296aaaa-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000001', 1500, 'a2966000-0000-0000-0000-000000000003', 'term:2027-01-01', '{2027-01,2027-02,2027-03}', now() - interval '1 day');
ALTER TABLE payments ENABLE TRIGGER payments_hold_rent_months_insert;
INSERT INTO housing_rent_months (org_id, member_id, month, payment_id) VALUES
  ('a296aaaa-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000001', '2027-01', 'a2967000-0000-0000-0000-000000000003'),
  ('a296aaaa-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000001', '2027-02', 'a2967000-0000-0000-0000-000000000003'),
  ('a296aaaa-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000001', '2027-03', 'a2967000-0000-0000-0000-000000000001');

CREATE FUNCTION pg_temp.holders(p_member int DEFAULT 1) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(right(month, 2) || '=' || right(payment_id::text, 1), ' ' ORDER BY month), '')
  FROM housing_rent_months WHERE member_id = ('a2962000-0000-0000-0000-00000000000' || p_member)::uuid
$$;
CREATE FUNCTION pg_temp.charge_march() RETURNS text LANGUAGE sql AS $$
  SELECT $q$INSERT INTO payments (org_id, member_id, amount, housing_assignment_id, rent_period) VALUES
    ('a296aaaa-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000001', 500, 'a2966000-0000-0000-0000-000000000001', '2027-03')$q$
$$;

SELECT is(pg_temp.holders(), '01=3 02=3 03=1', 'the first charge holds March');
SELECT set_config('request.jwt.claims', '{"sub":"a2960000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DELETE FROM payments WHERE id = 'a2967000-0000-0000-0000-000000000001';
RESET ROLE;
SELECT is(pg_temp.holders(), '01=3 02=3 03=2', 'when a treasurer deletes it, the oldest charge left takes March over');
SELECT throws_ok(pg_temp.charge_march(), '23505', NULL, 'so March can''t be charged again');
DELETE FROM payments WHERE id = 'a2967000-0000-0000-0000-000000000002';
SELECT is(pg_temp.holders(), '01=3 02=3 03=3', 'and again, down to the semester charge');
SELECT throws_ok(pg_temp.charge_march(), '23505', NULL, 'still charged once');
DELETE FROM payments WHERE id = 'a2967000-0000-0000-0000-000000000003';
SELECT is(pg_temp.holders(), '', 'with no charge left, the months are free');
SELECT lives_ok(pg_temp.charge_march(), 'and March can be charged');

-- Moving a charge to another month frees only what nothing else covers.
ALTER TABLE payments DISABLE TRIGGER payments_hold_rent_months_insert;
INSERT INTO payments (id, org_id, member_id, amount, housing_assignment_id, rent_period) VALUES
  ('a2967000-0000-0000-0000-000000000005', 'a296aaaa-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000001', 500, 'a2966000-0000-0000-0000-000000000002', '2027-03');
ALTER TABLE payments ENABLE TRIGGER payments_hold_rent_months_insert;
UPDATE payments SET rent_period = '2027-04' WHERE member_id = 'a2962000-0000-0000-0000-000000000001' AND rent_period = '2027-03' AND id <> 'a2967000-0000-0000-0000-000000000005';
SELECT is((SELECT string_agg(right(month, 2), ' ' ORDER BY month) FROM housing_rent_months WHERE member_id = 'a2962000-0000-0000-0000-000000000001'), '03 04', 'the charge left behind keeps March');

-- Removing the person or the chapter still works.
SELECT lives_ok($$DELETE FROM member_profiles WHERE id = 'a2962000-0000-0000-0000-000000000001'$$, 'a member with rent charges can be removed');
SELECT is(pg_temp.holders(), '', 'with their months');
SELECT lives_ok($$DELETE FROM organizations WHERE id = 'a296aaaa-0000-0000-0000-000000000000'$$, 'and a chapter too');
SELECT * FROM finish();
ROLLBACK;
