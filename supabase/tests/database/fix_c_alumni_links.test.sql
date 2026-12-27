-- Alumni records link to members by email (migration 353). Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a396aaaa-0000-0000-0000-000000000000', 'Chapter 396', 'fraternity', 'A396ONE1', 'a396-one'), ('a396bbbb-0000-0000-0000-000000000000', 'Other 396', 'fraternity', 'A396TWO2', 'a396-two');
INSERT INTO member_profiles (id, org_id, full_name, email) VALUES
  ('a3961000-0000-0000-0000-000000000001', 'a396aaaa-0000-0000-0000-000000000000', 'Here Already', 'here@x.test'),
  ('a3961000-0000-0000-0000-000000000009', 'a396bbbb-0000-0000-0000-000000000000', 'Elsewhere', 'later@x.test');
INSERT INTO alumni_profiles (id, org_id, full_name, email) VALUES
  ('a3962000-0000-0000-0000-000000000001', 'a396aaaa-0000-0000-0000-000000000000', 'Here Already', ' HERE@x.test '),
  ('a3962000-0000-0000-0000-000000000002', 'a396aaaa-0000-0000-0000-000000000000', 'Joins Later', 'later@x.test'),
  ('a3962000-0000-0000-0000-000000000003', 'a396aaaa-0000-0000-0000-000000000000', 'Here Already', NULL);

SELECT is((SELECT member_id FROM alumni_profiles WHERE id = 'a3962000-0000-0000-0000-000000000001'), 'a3961000-0000-0000-0000-000000000001'::uuid, 'linked when added, whatever the case');
SELECT is((SELECT member_id FROM alumni_profiles WHERE id = 'a3962000-0000-0000-0000-000000000002'), NULL, 'not to another chapter''s member');
SELECT is((SELECT member_id FROM alumni_profiles WHERE id = 'a3962000-0000-0000-0000-000000000003'), NULL, 'not by name alone');
INSERT INTO member_profiles (id, org_id, full_name, email) VALUES
  ('a3961000-0000-0000-0000-000000000002', 'a396aaaa-0000-0000-0000-000000000000', 'Joins Later', 'Later@x.test');
SELECT is((SELECT member_id FROM alumni_profiles WHERE id = 'a3962000-0000-0000-0000-000000000002'), 'a3961000-0000-0000-0000-000000000002'::uuid, 'linked when they join');

SELECT * FROM finish();
ROLLBACK;
