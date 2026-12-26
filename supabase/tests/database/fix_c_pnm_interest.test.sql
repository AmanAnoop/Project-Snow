-- One recruit per person from the public interest form (migration 282).
-- Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('f361aaaa-0000-0000-0000-000000000000', 'Interest chapter', 'fraternity', 'F361ONE1', 'f361-one'),
  ('f361bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'F361TWO2', 'f361-two');

SET LOCAL ROLE service_role;

SELECT submit_pnm_interest('f361aaaa-0000-0000-0000-000000000000',
  '{"full_name":"Sam Lee","email":"Sam@School.test","major":"Biology","interests":["golf"]}');
SELECT submit_pnm_interest('f361aaaa-0000-0000-0000-000000000000',
  '{"full_name":"Someone Else","email":" sam@school.test ","phone":"+1 (555) 010-0000","major":"History","hometown":"Tampa","interests":["golf","chess"],"communication_consent":true}');

SELECT is((SELECT count(*) FROM pnm_leads WHERE org_id = 'f361aaaa-0000-0000-0000-000000000000'), 1::bigint, 'the same email twice is one recruit');
SELECT results_eq(
  $$SELECT full_name, major, hometown, phone, interests, communication_consent, consent_source FROM pnm_leads WHERE org_id = 'f361aaaa-0000-0000-0000-000000000000'$$,
  $$VALUES ('Sam Lee', 'Biology', 'Tampa', '+1 (555) 010-0000', ARRAY['golf','chess'], true, 'interest_form')$$,
  'blanks are filled and saved answers stay');

SELECT submit_pnm_interest('f361aaaa-0000-0000-0000-000000000000', '{"full_name":"Sam Lee","phone":"555.010.0000"}');
SELECT is((SELECT count(*) FROM pnm_leads WHERE org_id = 'f361aaaa-0000-0000-0000-000000000000'), 1::bigint, 'the same phone written another way is one recruit');
SELECT is((SELECT communication_consent FROM pnm_leads WHERE org_id = 'f361aaaa-0000-0000-0000-000000000000'), true, 'consent is not taken away');

SELECT submit_pnm_interest('f361aaaa-0000-0000-0000-000000000000',
  '{"full_name":"Jo Park","email":"jo@school.test","phone":"555-010-0001"}');
SELECT submit_pnm_interest('f361aaaa-0000-0000-0000-000000000000',
  '{"full_name":"Jo Park","email":"jo@school.test","phone":"555-010-0002","communication_consent":true}');
SELECT results_eq(
  $$SELECT phone, communication_consent FROM pnm_leads WHERE email = 'jo@school.test'$$,
  $$VALUES ('555-010-0001', false)$$,
  'a different number neither replaces the saved one nor allows texting it');

SELECT submit_pnm_interest('f361aaaa-0000-0000-0000-000000000000', '{"full_name":"No Contact"}');
SELECT submit_pnm_interest('f361aaaa-0000-0000-0000-000000000000', '{"full_name":"No Contact"}');
SELECT is((SELECT count(*) FROM pnm_leads WHERE full_name = 'No Contact'), 2::bigint, 'a name alone matches nobody');

SELECT submit_pnm_interest('f361bbbb-0000-0000-0000-000000000000', '{"full_name":"Sam Lee","email":"sam@school.test"}');
SELECT is((SELECT count(*) FROM pnm_leads WHERE org_id = 'f361bbbb-0000-0000-0000-000000000000'), 1::bigint, 'each chapter keeps its own record');

RESET ROLE;
SELECT ok(NOT has_function_privilege('anon', 'public.submit_pnm_interest(uuid, jsonb)', 'EXECUTE'), 'signed-out people cannot call it');
SELECT ok(NOT has_function_privilege('authenticated', 'public.submit_pnm_interest(uuid, jsonb)', 'EXECUTE'), 'signed-in members cannot call it');

SELECT * FROM finish();
ROLLBACK;
