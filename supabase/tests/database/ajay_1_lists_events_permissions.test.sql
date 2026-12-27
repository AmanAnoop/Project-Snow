-- Chapter lists and event records by permission (migration 307). Run with: supabase test db
-- Everyone keeps what they had: 1 president, 2 treasurer, 3 advisor, 4 captain, 5 general member, 6 suspended president, 7 removed member, 8 another chapter's owner.
-- New: 9 to 12 are general members with a seat: 9 vendors, 10 events, 11 social, 12 photos.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) SELECT ('a3070000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p307-' || g || '@test.local' FROM generate_series(1, 12) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a307aaaa-0000-0000-0000-000000000000', 'Chapter 307', 'fraternity', 'A307ONE1', 'a307-one'), ('a307bbbb-0000-0000-0000-000000000000', 'Other 307', 'fraternity', 'A307TWO2', 'a307-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 8 THEN 'a307bbbb-0000-0000-0000-000000000000' ELSE 'a307aaaa-0000-0000-0000-000000000000' END::uuid, ('a3070000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'president', 'active'), (2, 'treasurer', 'active'), (3, 'advisor', 'active'), (4, 'captain', 'active'), (5, 'general_member', 'active'), (6, 'president', 'suspended'), (7, 'general_member', 'removed'), (8, 'owner', 'active'),
  (9, 'general_member', 'active'), (10, 'general_member', 'active'), (11, 'general_member', 'active'), (12, 'general_member', 'active')) AS p(n, role, status);
CREATE TEMP TABLE seat (n int, permission text);
INSERT INTO seat VALUES (9, 'manage_vendors'), (10, 'manage_events'), (11, 'manage_social'), (12, 'approve_photos');
INSERT INTO org_positions (id, org_id, key, title) SELECT ('a3073000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'a307aaaa-0000-0000-0000-000000000000', 'p307_' || n, permission FROM seat;
INSERT INTO position_permissions (position_id, permission) SELECT ('a3073000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, permission FROM seat;
INSERT INTO org_position_holders (org_id, position_id, user_id) SELECT 'a307aaaa-0000-0000-0000-000000000000', ('a3073000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, ('a3070000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid FROM seat;
INSERT INTO member_profiles (id, org_id, full_name, email) VALUES ('a3072000-0000-0000-0000-000000000001', 'a307aaaa-0000-0000-0000-000000000000', 'Pat', 'pat@p307.test'), ('a3072000-0000-0000-0000-000000000002', 'a307aaaa-0000-0000-0000-000000000000', 'Lee', 'lee@p307.test');
INSERT INTO events (id, org_id, title, type, starts_at, status) VALUES
  ('a3074000-0000-0000-0000-000000000001', 'a307aaaa-0000-0000-0000-000000000000', 'Dinner', 'other', now() + interval '5 days', 'upcoming'), ('a3074000-0000-0000-0000-000000000002', 'a307aaaa-0000-0000-0000-000000000000', 'Draft', 'other', now() + interval '6 days', 'draft');

-- One row in each table, and who adds, changes and removes.
-- Adding a photo request follows the rule for members, which this doesn't change.
CREATE TEMP TABLE rules (tbl text, cols text, vals text, col text, adds int[], changes int[], removes int[]);
INSERT INTO rules VALUES
  ('vendors', 'name, category', $v$'Bus', 'transport'$v$, 'name', '{1,2,3,4,9}', '{1,2,3,4,9}', '{1,2,3,4,9}'),
  ('org_location_presets', 'label', $v$'House'$v$, 'label', '{1,2,3,4,10}', '{1,2,3,4,10}', '{1,2,3,4,10}'),
  ('sms_templates', 'name, body', $v$'Hi', 'Hello'$v$, 'name', '{1,2,3,4}', '{1,2,3,4}', '{1,2,3,4}'),
  ('collab_posts', 'partner_org_name, title', $v$'Phi', 'Mixer'$v$, 'title', '{1,2,3,4,11}', '{1,2,3,4,11}', '{1,2,3,4,11}'),
  ('pr_compliance_reviews', 'checklist', $v$'[]'$v$, 'checklist', '{1,2,3,4,11}', '{1,2,3,4,11}', '{1,2,3,4,11}'),
  ('event_photo_prompt_batches', 'event_id, prompts', $v$'a3074000-0000-0000-0000-000000000001', '[]'$v$, 'prompts', '{1,2,3,4,12}', '{1,2,3,4,12}', '{1,2,3,4,12}'),
  ('photo_requests', 'description, category', $v$'Group photo', 'event'$v$, 'description', '{1,2,3,4,5,6,9,10,11,12}', '{1,2,3,4,12}', '{}'),
  ('risk_checklists', 'event_id', $v$'a3074000-0000-0000-0000-000000000002'$v$, 'org_id', '{1,2,3,4,10}', '{1,2,3,4,10}', '{1,2,3,4,10}'),
  ('event_debriefs', 'event_id, submitted_by', $v$'a3074000-0000-0000-0000-000000000001', auth.uid()$v$, 'went_well', '{1,2,3,4,10}', '{1,2,3,4,10}', '{}');

-- Runs s as person n (null is signed out) and puts everything back: 'yes' or 'no'.
CREATE FUNCTION pg_temp.can(n int, s text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n IS NULL THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3070000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  BEGIN
    EXECUTE s;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = CASE WHEN v_rows > 0 THEN 'yes' ELSE 'no' END;
  EXCEPTION
    WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM;
    WHEN insufficient_privilege THEN RETURN 'no';
  END;
END;
$$;
CREATE FUNCTION pg_temp.ins(r rules) RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO %I (org_id, %s) VALUES (%L, %s)', r.tbl, r.cols, 'a307aaaa-0000-0000-0000-000000000000', r.vals);
$$;
GRANT SELECT ON rules TO authenticated, anon;

SET LOCAL ROLE authenticated;
SELECT is(pg_temp.can(n, pg_temp.ins(r)), CASE WHEN n = ANY (adds) THEN 'yes' ELSE 'no' END, format('%s: person %s adds', tbl, n)) FROM rules r, generate_series(1, 12) n ORDER BY tbl, n;
RESET ROLE;
DO $$ DECLARE r rules; BEGIN FOR r IN SELECT * FROM rules LOOP EXECUTE replace(pg_temp.ins(r), 'auth.uid()', 'NULL'); END LOOP; END; $$;
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.can(n, format('UPDATE %I SET %I = %I', tbl, col, col)), CASE WHEN n = ANY (changes) THEN 'yes' ELSE 'no' END, format('%s: person %s changes', tbl, n)) FROM rules, generate_series(1, 12) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('DELETE FROM %I', tbl)), CASE WHEN n = ANY (removes) THEN 'yes' ELSE 'no' END, format('%s: person %s removes', tbl, n)) FROM rules, generate_series(1, 12) n ORDER BY tbl, n;
-- Two lists only officers read.
SELECT is(pg_temp.can(n, 'SELECT 1 FROM sms_templates'), CASE WHEN n <= 4 THEN 'yes' ELSE 'no' END, format('text templates: person %s reads', n)) FROM generate_series(1, 12) n;
SELECT is(pg_temp.can(n, 'SELECT 1 FROM event_debriefs'), CASE WHEN n <= 4 OR n = 10 THEN 'yes' ELSE 'no' END, format('debriefs: person %s reads', n)) FROM generate_series(1, 12) n;

-- ── Events ───────────────────────────────────────────────────
SELECT is(pg_temp.can(n, $$SELECT 1 FROM events WHERE status = 'draft'$$), CASE WHEN n <= 4 OR n = 10 THEN 'yes' ELSE 'no' END, format('person %s sees a draft', n)) FROM generate_series(1, 12) n;
SELECT is(pg_temp.can(n, $$UPDATE events SET description = 'x' WHERE org_id = 'a307aaaa-0000-0000-0000-000000000000'$$), CASE WHEN n <= 4 OR n = 10 THEN 'yes' ELSE 'no' END, format('person %s changes an event', n)) FROM generate_series(1, 12) n;
SELECT is(pg_temp.can(n, $$INSERT INTO event_rsvps (event_id, member_id, status) VALUES ('a3074000-0000-0000-0000-000000000001', 'a3072000-0000-0000-0000-000000000001', 'going')$$), CASE WHEN n <= 4 OR n = 10 THEN 'yes' ELSE 'no' END,
  format('person %s answers for someone else', n)) FROM generate_series(1, 12) n;
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
INSERT INTO event_comments (event_id, org_id, author_id, body) VALUES ('a3074000-0000-0000-0000-000000000001', 'a307aaaa-0000-0000-0000-000000000000', 'a3070000-0000-0000-0000-000000000005', 'Nice');
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.can(n, 'DELETE FROM event_comments'), CASE WHEN n <= 5 OR n = 10 THEN 'yes' ELSE 'no' END, format('person %s removes a comment by person 5', n)) FROM generate_series(1, 12) n;
SET LOCAL ROLE anon;
SELECT is(pg_temp.can(NULL, pg_temp.ins(r)), 'no', tbl || ': a signed-out person cannot add') FROM rules r;
SELECT is(pg_temp.can(NULL, format('SELECT 1 FROM %I', tbl)), 'no', tbl || ': or read') FROM rules;

-- ── Every role, and every rule ───────────────────────────────
RESET ROLE;
-- Person 5 takes each role in turn.
CREATE FUNCTION pg_temp.as_role(p_role text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', '{}', true);
  UPDATE org_members SET role = p_role WHERE org_id = 'a307aaaa-0000-0000-0000-000000000000' AND user_id = 'a3070000-0000-0000-0000-000000000005';
  PERFORM set_config('request.jwt.claims', '{"sub":"a3070000-0000-0000-0000-000000000005","role":"authenticated"}', true);
  RETURN format('%s %s %s', is_org_officer('a307aaaa-0000-0000-0000-000000000000'), has_permission('a307aaaa-0000-0000-0000-000000000000', 'keep_chapter_lists'), has_permission('a307aaaa-0000-0000-0000-000000000000', 'keep_event_records'));
END;
$$;
SELECT matches(pg_temp.as_role(role), '^(t t t|f f f)$', role || ' has both exactly when they were let in before') FROM (SELECT DISTINCT role FROM role_permissions) r;
SELECT set_config('request.jwt.claims', '{}', true);
SELECT is((SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND coalesce(qual, '') || coalesce(with_check, '') ~ 'is_org_officer\('
  AND tablename IN ('vendors', 'org_location_presets', 'sms_templates', 'collab_posts', 'pr_compliance_reviews', 'yearbook_sections', 'photo_requests', 'event_photo_prompt_batches',
    'events', 'event_rsvps', 'event_comments', 'event_debriefs', 'risk_checklists', 'risk_checklist_items')), 0::bigint, 'no rule on these tables uses the broad check');
SELECT cmp_ok((SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'yearbook_sections' AND coalesce(qual, '') ~ 'keep_chapter_lists'), '>=', 1::bigint, 'yearbook sections follow the same rule');
SELECT cmp_ok((SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'risk_checklist_items' AND coalesce(qual, '') || coalesce(with_check, '') ~ 'keep_event_records'), '>=', 2::bigint, 'and so do checklist items');
SELECT is((SELECT count(*) FROM permissions WHERE key LIKE 'keep\_%' AND delegable), 0::bigint, 'the new permissions can''t be put on a seat');
-- my_orgs_with() gives the same answer as has_permission(), for every person here and every permission.
CREATE FUNCTION pg_temp.differs(n int) RETURNS bigint LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'a3070000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
  RETURN (SELECT count(*) FROM permissions p, organizations o WHERE o.id IN ('a307aaaa-0000-0000-0000-000000000000', 'a307bbbb-0000-0000-0000-000000000000')
    AND has_permission(o.id, p.key) IS DISTINCT FROM (o.id IN (SELECT my_orgs_with(ARRAY[p.key]))));
END;
$$;
SELECT is(pg_temp.differs(n), 0::bigint, format('person %s: both checks agree on every permission in both chapters', n)) FROM generate_series(1, 12) n;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT is((SELECT count(*) FROM my_orgs_with(ARRAY(SELECT key FROM permissions))), 0::bigint, 'and nobody signed out has a chapter');
SELECT set_config('request.jwt.claims', '{}', true);

-- For whoever reviews this: how long a member's read of 500 events takes, with the earlier check and with this one.
INSERT INTO events (org_id, title, type, starts_at, status) SELECT 'a307aaaa-0000-0000-0000-000000000000', 'Many ' || g, 'other', now() + interval '9 days', 'upcoming' FROM generate_series(1, 500) g;
CREATE FUNCTION pg_temp.time_events() RETURNS int LANGUAGE plpgsql AS $$
DECLARE v_start timestamptz; v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"a3070000-0000-0000-0000-000000000009","role":"authenticated"}', true);
  v_start := clock_timestamp();
  EXECUTE 'SELECT count(title) FROM events' INTO v_rows;
  RETURN round(extract(epoch FROM clock_timestamp() - v_start) * 1000);
END;
$$;
CREATE TEMP TABLE timing (which text, ms int);
GRANT ALL ON timing TO authenticated;
SET LOCAL ROLE authenticated;
INSERT INTO timing SELECT 'now', pg_temp.time_events();
RESET ROLE;
CREATE TEMP TABLE saved_rules AS SELECT policyname, qual, with_check FROM pg_policies WHERE schemaname = 'public' AND tablename = 'events' AND coalesce(qual, '') || coalesce(with_check, '') ~ 'my_orgs_with';
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT policyname, regexp_replace(qual, '\(org_id IN \( SELECT (public\.)?my_orgs_with\([^)]*\]\) AS my_orgs_with\)\)', 'public.is_org_officer(org_id)', 'g') AS q FROM saved_rules WHERE qual IS NOT NULL LOOP
    EXECUTE format('ALTER POLICY %I ON public.events USING (%s)', r.policyname, r.q);
  END LOOP;
END; $$;
SET LOCAL ROLE authenticated;
INSERT INTO timing SELECT 'before', pg_temp.time_events();
RESET ROLE;
SELECT diag(format('A member reads 500 events: %s ms with the earlier check, %s ms now', (SELECT ms FROM timing WHERE which = 'before'), (SELECT ms FROM timing WHERE which = 'now')));
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT * FROM saved_rules WHERE qual IS NOT NULL LOOP EXECUTE format('ALTER POLICY %I ON public.events USING (%s)', r.policyname, r.qual); END LOOP;
END; $$;
SELECT set_config('request.jwt.claims', '{}', true);

-- For whoever reviews this: what is left for later.
SELECT diag('Still on the broad officer check: ' || coalesce(string_agg(DISTINCT tablename, ', '), 'nothing')) FROM pg_policies WHERE schemaname = 'public' AND coalesce(qual, '') || coalesce(with_check, '') ~ 'is_org_officer\(';

SELECT * FROM finish();
ROLLBACK;
