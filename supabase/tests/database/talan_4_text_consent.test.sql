-- A recruit is texted only with recorded consent for that number (migration 335). Run with: supabase test db
-- People: 1 recruitment chair, 2 member, 3 suspended recruitment chair, 4 another chapter's president.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a3350000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p335-' || g || '@test.local' FROM generate_series(1, 4) g;
INSERT INTO profiles (id, full_name) VALUES ('a3350000-0000-0000-0000-000000000001', 'Pat Lee') ON CONFLICT (id) DO UPDATE SET full_name = excluded.full_name;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a335aaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'A335ONE1', 'a335-one'), ('a335bbbb-0000-0000-0000-000000000000', 'Beta', 'fraternity', 'A335TWO2', 'a335-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a335aaaa-0000-0000-0000-000000000000', 'a3350000-0000-0000-0000-000000000001', 'recruitment_chair', 'active'),
  ('a335aaaa-0000-0000-0000-000000000000', 'a3350000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a335aaaa-0000-0000-0000-000000000000', 'a3350000-0000-0000-0000-000000000003', 'recruitment_chair', 'suspended'),
  ('a335bbbb-0000-0000-0000-000000000000', 'a3350000-0000-0000-0000-000000000004', 'president', 'active');

CREATE FUNCTION pg_temp.act(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int; v text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3350000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE p_sql; GET DIAGNOSTICS v_rows = ROW_COUNT; v := v_rows::text; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END;
$$;
CREATE FUNCTION pg_temp.may(p_phone text) RETURNS boolean LANGUAGE sql AS $$ SELECT public.may_text_recruit('a335aaaa-0000-0000-0000-000000000000', p_phone) $$;
CREATE FUNCTION pg_temp.record(p_name text) RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN communication_consent THEN 'yes' ELSE 'no' END || ' ' || coalesce(consent_source, '-') || ' ' || coalesce(consent_recorded_by_name, '-') || ' ' || coalesce(consent_timestamp::date - current_date, -1)
  FROM public.pnm_leads WHERE full_name = p_name;
$$;

-- ── However a recruit is added ───────────────────────────────
INSERT INTO pnm_leads (org_id, full_name, phone) VALUES ('a335aaaa-0000-0000-0000-000000000000', 'Imported', '(555) 010-0001');
SELECT is(pg_temp.may('+15550100001'), false, 'a recruit nobody asked is not texted');
INSERT INTO pnm_leads (org_id, full_name, phone, communication_consent, consent_timestamp) VALUES ('a335aaaa-0000-0000-0000-000000000000', 'Import says yes', '555-010-0002', true, '2020-01-01');
SELECT is(pg_temp.record('Import says yes'), 'no - - -1', 'an import that says yes, but not how, records nothing');
SELECT is(pg_temp.may('+15550100002'), false, 'and is not texted');
SELECT submit_pnm_interest('a335aaaa-0000-0000-0000-000000000000', '{"full_name":"Form","phone":"555 010 0003","communication_consent":true}');
SELECT is(pg_temp.record('Form'), 'yes interest_form - 0', 'the interest form records when and how');
SELECT is(pg_temp.may('+15550100003'), true, 'and they are texted');
SELECT submit_pnm_interest('a335aaaa-0000-0000-0000-000000000000', '{"full_name":"Form no","phone":"555 010 0004","communication_consent":false}');
SELECT is(pg_temp.may('+15550100004'), false, 'not when the box was left empty');
SELECT is(pg_temp.may('+15550109999'), true, 'a number that is no recruit''s follows the other rules');
SELECT is(may_text_recruit('a335bbbb-0000-0000-0000-000000000000', '+15550100001'), true, 'nor does another chapter''s recruit count');

-- ── An officer records it ────────────────────────────────────
SELECT is(pg_temp.act(1, $$UPDATE pnm_leads SET communication_consent = true, consent_source = 'in_person', consent_timestamp = '2020-01-01', consent_recorded_by_name = 'Nobody' WHERE full_name = 'Imported'$$), '1', 'the recruitment chair records consent');
SELECT is(pg_temp.record('Imported'), 'yes in_person Pat Lee 0', 'with their own name and today''s date, whatever is sent');
SELECT is(pg_temp.may('+15550100001'), true, 'and the recruit is texted');
SELECT is(pg_temp.act(1, $$UPDATE pnm_leads SET consent_timestamp = '2020-01-01', consent_recorded_by_name = 'Nobody' WHERE full_name = 'Imported'$$), '1', 'changing the record afterwards');
SELECT is(pg_temp.record('Imported'), 'yes in_person Pat Lee 0', 'has no effect');
SELECT is(pg_temp.act(1, $$UPDATE pnm_leads SET communication_consent = true, consent_source = 'interest_form' WHERE full_name = 'Form no'$$), '1', 'an officer who says it was the form');
SELECT is(pg_temp.record('Form no'), 'yes manual_entry Pat Lee 0', 'is recorded as the officer');
SELECT is(pg_temp.act(1, $$UPDATE pnm_leads SET communication_consent = true WHERE full_name = 'Import says yes'$$), '1', 'consent without saying how');
SELECT is(pg_temp.record('Import says yes'), 'no - - -1', 'is not recorded');
SELECT ok(pg_temp.act(n, $$UPDATE pnm_leads SET communication_consent = true, consent_source = 'in_person' WHERE full_name = 'Import says yes'$$) IN ('0', '42501'), who || ' can''t record it') FROM (VALUES (2, 'a member'), (3, 'a suspended recruitment chair'), (4, 'another chapter''s president'), (0, 'someone signed out')) AS p(n, who);
SELECT is(pg_temp.act(n, $$SELECT may_text_recruit('a335aaaa-0000-0000-0000-000000000000', '+15550100001')$$), '42501', 'person ' || n || ' can''t ask who may be texted') FROM unnest(ARRAY[0, 1, 2]) AS n;

-- ── It belongs to the number, and can be taken back ──────────
UPDATE pnm_leads SET phone = '+1 555 010 0003' WHERE full_name = 'Form';
SELECT is(pg_temp.record('Form'), 'yes interest_form - 0', 'the same number written another way keeps it');
UPDATE pnm_leads SET phone = '555-010-0033' WHERE full_name = 'Form';
SELECT is(pg_temp.record('Form') || ' ' || pg_temp.may('+15550100033'), 'no - - -1 false', 'a new number needs a new answer');
UPDATE pnm_leads SET opted_out = true WHERE full_name = 'Imported';
SELECT is(pg_temp.may('+15550100001'), false, 'someone who asked for no more isn''t texted');
SELECT is(pg_temp.act(1, $$UPDATE pnm_leads SET opted_out = false, communication_consent = false WHERE full_name = 'Imported'$$), '1', 'consent is taken back');
SELECT is(pg_temp.record('Imported') || ' ' || pg_temp.may('+15550100001'), 'no - - -1 false', 'and the texts stop');
INSERT INTO member_profiles (org_id, full_name, email, phone) VALUES ('a335aaaa-0000-0000-0000-000000000000', 'Joined', 'joined@p335.test', '5550100001');
SELECT is(pg_temp.may('+15550100001'), true, 'once they are on the roster, the rules for members apply');

SELECT * FROM finish();
ROLLBACK;
