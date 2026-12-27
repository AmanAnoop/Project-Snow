-- Injury details stay with the player and the roles that handle injuries; the roster says only "unavailable" (migration 328). Run with: supabase test db
-- One person for each role, then: a plain member with each seat, a suspended coach, another team's coach. The hurt player has the role "player".
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

CREATE TEMP TABLE person (n int PRIMARY KEY, who text, role text, status text DEFAULT 'active', org text DEFAULT 'a328aaaa', seat text);
INSERT INTO person (n, who, role) SELECT row_number() OVER (ORDER BY role COLLATE "C"), role, role FROM (SELECT DISTINCT role FROM role_permissions UNION SELECT unnest(ARRAY['player', 'general_member'])) r;
INSERT INTO person VALUES (101, 'a member with the view seat', 'general_member', 'active', 'a328aaaa', 'view_injuries'), (102, 'a member with the manage seat', 'general_member', 'active', 'a328aaaa', 'manage_injuries'),
  (103, 'a suspended coach', 'coach', 'suspended', 'a328aaaa', NULL), (104, 'another team''s coach', 'coach', 'active', 'a328bbbb', NULL);
CREATE FUNCTION pg_temp.uid(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('a3280000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.member(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('a3281000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
INSERT INTO auth.users (id, email) SELECT pg_temp.uid(n), 'p328-' || n || '@test.local' FROM person;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a328aaaa-0000-0000-0000-000000000000', 'Rugby', 'club_sports', 'A328ONE1', 'a328-one'), ('a328bbbb-0000-0000-0000-000000000000', 'Rowing', 'club_sports', 'A328TWO2', 'a328-two');
INSERT INTO org_members (org_id, user_id, role, status) SELECT (org || '-0000-0000-0000-000000000000')::uuid, pg_temp.uid(n), role, status::member_status FROM person;
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) SELECT pg_temp.member(n), (org || '-0000-0000-0000-000000000000')::uuid, pg_temp.uid(n), who, 'm' || n || '@p328.test' FROM person;
INSERT INTO org_positions (id, org_id, key, title) SELECT ('a3282000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'a328aaaa-0000-0000-0000-000000000000', 'p328_' || n, seat FROM person WHERE seat IS NOT NULL;
INSERT INTO position_permissions (position_id, permission) SELECT ('a3282000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, seat FROM person WHERE seat IS NOT NULL;
INSERT INTO org_position_holders (org_id, position_id, user_id) SELECT 'a328aaaa-0000-0000-0000-000000000000', ('a3282000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, pg_temp.uid(n) FROM person WHERE seat IS NOT NULL;
CREATE TEMP TABLE hurt AS SELECT n FROM person WHERE role = 'player';
INSERT INTO sports_injuries (id, org_id, member_id, incident_date, context, body_area, severity, description)
SELECT 'a3283000-0000-0000-0000-000000000001', 'a328aaaa-0000-0000-0000-000000000000', pg_temp.member(n), '2026-12-01', 'game', 'knee', 'severe', 'Torn' FROM hurt;

-- Rows person p read or changed, or the refusal's code. Changes are undone.
CREATE FUNCTION pg_temp.can(p int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int; v text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN p = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', pg_temp.uid(p), 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN p = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RAISE EXCEPTION 'undo' USING ERRCODE = 'ZZ999', DETAIL = v_rows::text;
  EXCEPTION WHEN SQLSTATE 'ZZ999' THEN GET STACKED DIAGNOSTICS v = PG_EXCEPTION_DETAIL; WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  RETURN v;
END;
$$;
CREATE TEMP TABLE act (what text, stmt text);
INSERT INTO act SELECT 'read', 'SELECT 1 FROM sports_injuries'
UNION ALL SELECT 'file', format('INSERT INTO sports_injuries (org_id, member_id, incident_date, context, body_area, severity, description) VALUES (%L, %L, ''2026-12-02'', ''game'', ''arm'', ''minor'', ''x'')', 'a328aaaa-0000-0000-0000-000000000000', pg_temp.member(n)) FROM hurt
UNION ALL SELECT 'clear', 'UPDATE sports_injuries SET is_cleared = true'
UNION ALL SELECT 'remove', 'DELETE FROM sports_injuries';
CREATE FUNCTION pg_temp.who_can(p_what text) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(who, ', ' ORDER BY n) FROM person, act WHERE what = p_what AND pg_temp.can(n, stmt) = '1';
$$;
-- By hand: the roles that could before.
SELECT is(pg_temp.who_can('read'), 'advisor, captain, co_captain, coach, owner, player, president, safety_officer, a member with the view seat, a member with the manage seat', 'who reads the report: the player, the injury roles and seats');
SELECT is(pg_temp.who_can(w), 'captain, coach, owner, president, safety_officer, a member with the manage seat', 'who may ' || w || ' a report') FROM unnest(ARRAY['file', 'clear', 'remove']) AS w;
SELECT isnt(pg_temp.can(0, stmt), '1', 'someone signed out can''t ' || what) FROM act;
SELECT is(pg_temp.can(n, format('INSERT INTO sports_injuries (org_id, member_id, incident_date, context, body_area, severity, description) VALUES (%L, %L, ''2026-12-02'', ''game'', ''arm'', ''minor'', ''x'')', 'a328aaaa-0000-0000-0000-000000000000', pg_temp.member(104))), '42501', 'a coach can''t file a report on another team''s player')
FROM person WHERE who = 'coach';

-- ── What the roster says ─────────────────────────────────────
CREATE FUNCTION pg_temp.roster() RETURNS text LANGUAGE sql AS $$
  SELECT mp.is_injured || ' ' || mp.is_unavailable FROM public.member_profiles mp JOIN hurt ON mp.id = pg_temp.member(hurt.n);
$$;
SELECT is(pg_temp.roster(), 'false true', 'an open report makes the player unavailable, and nothing else');
SELECT is(pg_temp.can(n, 'SELECT 1 FROM member_profiles WHERE is_unavailable'), '1', 'a teammate reads that') FROM person WHERE who = 'general_member';
INSERT INTO sports_injuries (id, org_id, member_id, incident_date, context, body_area, severity, description)
SELECT 'a3283000-0000-0000-0000-000000000002', 'a328aaaa-0000-0000-0000-000000000000', pg_temp.member(n), '2026-12-05', 'game', 'arm', 'minor', 'x' FROM hurt;
UPDATE sports_injuries SET is_cleared = true WHERE id = 'a3283000-0000-0000-0000-000000000001';
SELECT is(pg_temp.roster(), 'false true', 'clearing one of two keeps them out');
UPDATE member_profiles SET is_unavailable = false WHERE id IN (SELECT pg_temp.member(n) FROM hurt);
SELECT is(pg_temp.roster(), 'false true', 'nobody can mark them available by hand');
UPDATE sports_injuries SET is_cleared = true;
SELECT is(pg_temp.roster(), 'false false', 'clearing the last one brings them back');
UPDATE member_profiles SET is_injured = true WHERE id IN (SELECT pg_temp.member(n) FROM hurt);
SELECT is(pg_temp.roster(), 'false false', 'the old flag stays empty, whatever is sent');
UPDATE sports_injuries SET is_cleared = false WHERE id = 'a3283000-0000-0000-0000-000000000002';
DELETE FROM sports_injuries WHERE id = 'a3283000-0000-0000-0000-000000000002';
SELECT is(pg_temp.roster(), 'false false', 'removing a report counts too');

SELECT * FROM finish();
ROLLBACK;
