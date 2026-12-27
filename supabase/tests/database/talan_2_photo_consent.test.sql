-- Who says who is in a photo, who may ask not to be posted, and that such a photo is never approved or opened (migration 334). Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

CREATE TEMP TABLE person (n int PRIMARY KEY, who text, role text, status text DEFAULT 'active', org text DEFAULT 'a333aaaa');
INSERT INTO person (n, who, role) VALUES (1, 'the uploader', 'general_member'), (2, 'the person', 'general_member'), (3, 'another member', 'general_member'), (4, 'the PR chair', 'pr_chair'),
  (5, 'the president', 'president'), (6, 'a suspended PR chair', 'pr_chair'), (7, 'another chapter''s PR chair', 'pr_chair');
UPDATE person SET status = 'suspended' WHERE n = 6;
UPDATE person SET org = 'a333bbbb' WHERE n = 7;
CREATE FUNCTION pg_temp.uid(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('a3330000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.member(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('a3331000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.photo(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('a3332000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
INSERT INTO auth.users (id, email) SELECT pg_temp.uid(n), 'p333-' || n || '@test.local' FROM person;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a333aaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'A333ONE1', 'a333-one'), ('a333bbbb-0000-0000-0000-000000000000', 'Beta', 'fraternity', 'A333TWO2', 'a333-two');
INSERT INTO org_members (org_id, user_id, role, status) SELECT (org || '-0000-0000-0000-000000000000')::uuid, pg_temp.uid(n), role, status::member_status FROM person;
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) SELECT pg_temp.member(n), (org || '-0000-0000-0000-000000000000')::uuid, pg_temp.uid(n), who, 'm' || n || '@p333.test' FROM person;
-- 1 and 2 approved, 3 waiting, 4 approved with nobody listed.
INSERT INTO photos (id, org_id, uploaded_by, storage_path, url, status, is_instagram_ready)
SELECT pg_temp.photo(n), 'a333aaaa-0000-0000-0000-000000000000', pg_temp.uid(1), 'a333aaaa-0000-0000-0000-000000000000/p' || n || '.jpg', 'x', (CASE n WHEN 3 THEN 'pending' ELSE 'approved' END)::photo_status, n <> 3 FROM generate_series(1, 4) n;
INSERT INTO storage.objects (bucket_id, name, owner) SELECT 'photos', storage_path, uploaded_by FROM photos WHERE org_id = 'a333aaaa-0000-0000-0000-000000000000';

-- Person p's statement: rows, or the refusal's code. Undone unless it is kept.
CREATE FUNCTION pg_temp.can(p int, p_sql text, p_keep boolean DEFAULT false) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int; v text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN p = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', pg_temp.uid(p), 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN p = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v := v_rows::text;
    IF NOT p_keep THEN RAISE EXCEPTION 'undo' USING ERRCODE = 'ZZ999', DETAIL = v; END IF;
  EXCEPTION WHEN SQLSTATE 'ZZ999' THEN GET STACKED DIAGNOSTICS v = PG_EXCEPTION_DETAIL; WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END;
$$;
CREATE FUNCTION pg_temp.tag(p_photo int, p_member int, p_in boolean DEFAULT true) RETURNS text LANGUAGE sql AS $$ SELECT format('SELECT public.set_photo_person(%L, %L, %L)', pg_temp.photo(p_photo), pg_temp.member(p_member), p_in) $$;
CREATE FUNCTION pg_temp.choose(p_member int, p_no boolean) RETURNS text LANGUAGE sql AS $$ SELECT format('SELECT public.set_photo_choice(%L, %L, %L)', 'a333aaaa-0000-0000-0000-000000000000', pg_temp.member(p_member), p_no) $$;
CREATE FUNCTION pg_temp.status(n int) RETURNS text LANGUAGE sql AS $$ SELECT status::text || ' ' || is_instagram_ready::text FROM public.photos WHERE id = pg_temp.photo(n) $$;
CREATE FUNCTION pg_temp.who_can(p_sql text) RETURNS text LANGUAGE sql AS $$ SELECT string_agg(who, ', ' ORDER BY n) FROM person WHERE pg_temp.can(n, p_sql) = '1' $$;

-- ── Who may say who is in a photo ────────────────────────────
SELECT is(pg_temp.who_can(pg_temp.tag(1, 2)), 'the uploader, the person, the PR chair, the president', 'who may list the person in a photo');
SELECT is(pg_temp.can(3, pg_temp.tag(1, 3)), '1', 'a member lists themselves');
SELECT is(pg_temp.can(2, pg_temp.tag(3, 2)), '42501', 'but not in a photo they can''t see yet');
SELECT is(pg_temp.can(0, pg_temp.tag(1, 2)), '42501', 'nobody signed out');
SELECT is(pg_temp.can(4, pg_temp.tag(1, 7)), '42501', 'nor someone from another chapter');
SELECT is(pg_temp.can(4, format('INSERT INTO photo_people (photo_id, member_id) VALUES (%L, %L)', pg_temp.photo(1), pg_temp.member(3))), '42501', 'only through the function');

-- ── Who may choose ───────────────────────────────────────────
SELECT is(pg_temp.who_can(pg_temp.choose(2, true)), 'the person, the PR chair, the president', 'who may ask for the person');
SELECT is(pg_temp.can(6, pg_temp.choose(6, true)), '1', 'a suspended member still chooses for themselves');
SELECT is(pg_temp.can(0, pg_temp.choose(2, true)), '42501', 'nobody signed out');
SELECT is(pg_temp.can(4, format('INSERT INTO photo_choices (member_id, org_id, do_not_post, chosen_by_member) VALUES (%L, %L, true, false)', pg_temp.member(3), 'a333aaaa-0000-0000-0000-000000000000')), '42501', 'only through the function');

-- ── What it does ─────────────────────────────────────────────
SELECT is(pg_temp.can(1, pg_temp.tag(1, 2), true) || pg_temp.can(1, pg_temp.tag(3, 2), true), '11', 'the person is in an approved photo and one waiting');
SELECT is(pg_temp.status(1), 'approved true', 'which changes nothing yet');
SELECT is(pg_temp.can(3, format('SELECT 1 FROM photos WHERE id = %L', pg_temp.photo(1))), '1', 'members see it');
SELECT is(pg_temp.can(2, pg_temp.choose(2, true), true), '1', 'then the person asks not to be posted');
SELECT is(pg_temp.status(1) || ', ' || pg_temp.status(3), 'do_not_post false, do_not_post false', 'both photos are held back at once');
SELECT is(pg_temp.status(2) || ', ' || pg_temp.status(4), 'approved true, approved true', 'the others are not');
SELECT is(pg_temp.can(1, pg_temp.tag(2, 2), true), '1', 'the person is listed in another');
SELECT is(pg_temp.status(2), 'do_not_post false', 'and that one is held back too');

SELECT is(pg_temp.can(n, format('UPDATE photos SET status = %L WHERE id = %L', s, pg_temp.photo(1))), 'P0001', who || ' can''t mark it ' || s)
FROM person, unnest(ARRAY['approved', 'chapter_only', 'pending']) s WHERE n IN (4, 5);
SELECT is(pg_temp.can(4, format('UPDATE photos SET is_instagram_ready = true WHERE id = %L', pg_temp.photo(1)), true), '1', 'marking it ready for Instagram');
SELECT is(pg_temp.status(1), 'do_not_post false', 'has no effect');
SELECT is(pg_temp.can(4, format('UPDATE photos SET status = ''removed'' WHERE id = %L', pg_temp.photo(1))), '1', 'it can still be removed');
UPDATE photos SET do_not_post = true WHERE id = pg_temp.photo(4);
SELECT is(pg_temp.status(4), 'do_not_post false', 'an officer''s own mark does the same');
SELECT is(pg_temp.can(4, format('UPDATE photos SET status = ''approved'', do_not_post = false WHERE id = %L', pg_temp.photo(4))), '1', 'and an officer can take that back');

-- ── Who still sees it ────────────────────────────────────────
SELECT is(pg_temp.can(n, format('SELECT 1 FROM photos WHERE id = %L', pg_temp.photo(1))), '0', who || ' doesn''t see it any more') FROM person WHERE n IN (3, 7);
SELECT is(pg_temp.who_can('SELECT 1 FROM storage.objects WHERE bucket_id = ''photos'' AND name LIKE ''a333aaaa%/p1.jpg'''), 'the uploader, the PR chair, the president', 'who opens its file');
SELECT is(pg_temp.can(3, 'SELECT 1 FROM storage.objects WHERE bucket_id = ''photos'' AND name LIKE ''a333aaaa%'''), '0', 'a member opens none of the four now');
SELECT is(pg_temp.who_can('SELECT 1 FROM photo_choices'), 'the person, the PR chair, the president', 'who sees the choice');

-- ── Taking it back ───────────────────────────────────────────
SELECT is(pg_temp.can(1, pg_temp.tag(1, 2, false)), '42501', 'the uploader can''t take the person off the photo now');
SELECT is(pg_temp.can(4, pg_temp.tag(1, 2, false)), '1', 'someone who reviews photos can, if it was a mistake');
SELECT is(pg_temp.can(5, pg_temp.choose(2, false)), '42501', 'nobody else changes what the person chose');
SELECT is(pg_temp.can(4, pg_temp.choose(3, true), true), '1', 'what a reviewer recorded for someone');
SELECT is(pg_temp.can(4, pg_temp.choose(3, false)), '1', 'a reviewer can take back');
SELECT is(pg_temp.can(2, pg_temp.choose(2, false), true), '1', 'the person changes their mind');
SELECT is(pg_temp.status(1), 'do_not_post false', 'nothing is posted by itself');
SELECT is(pg_temp.can(4, format('UPDATE photos SET status = ''approved'' WHERE id = %L', pg_temp.photo(1))), '1', 'an officer may approve it again');

-- ── Whatever else an officer has marked the photo ────────────
-- 5 flagged, 6 removed, each before and after the person asks.
INSERT INTO photos (id, org_id, uploaded_by, storage_path, url, status)
SELECT pg_temp.photo(n), 'a334aaaa-0000-0000-0000-000000000000', pg_temp.uid(1), 'a334aaaa-0000-0000-0000-000000000000/p' || n || '.jpg', 'x', (CASE n WHEN 5 THEN 'flagged' ELSE 'removed' END)::photo_status FROM generate_series(5, 6) n;
INSERT INTO storage.objects (bucket_id, name, owner) SELECT 'photos', storage_path, uploaded_by FROM photos WHERE id IN (pg_temp.photo(5), pg_temp.photo(6));
CREATE FUNCTION pg_temp.opens(n int, p_photo int) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.can(n, format('SELECT 1 FROM storage.objects WHERE bucket_id = ''photos'' AND name LIKE ''a334aaaa%%/p%s.jpg''', p_photo)) $$;
CREATE FUNCTION pg_temp.held(n int) RETURNS text LANGUAGE sql AS $$ SELECT status || ' ' || held_for_person FROM public.photos WHERE id = pg_temp.photo(n) $$;
SELECT is(pg_temp.opens(3, 5), '1', 'before the choice, a member can open a flagged photo''s file');
SELECT pg_temp.can(4, pg_temp.tag(5, 2), true), pg_temp.can(4, pg_temp.tag(6, 2), true);
SELECT is(pg_temp.held(5) || ', ' || pg_temp.held(6), 'flagged false, removed false', 'listing the person changes nothing yet');
SELECT is(pg_temp.can(2, pg_temp.choose(2, true), true), '1', 'the person asks');
SELECT is(pg_temp.held(5) || ', ' || pg_temp.held(6), 'flagged true, removed true', 'both are held, and keep the officer''s mark');
SELECT is(pg_temp.opens(3, n), '0', 'a member opens neither file: ' || n) FROM unnest(ARRAY[5, 6]) AS n;
SELECT is(pg_temp.opens(4, 5) || pg_temp.opens(1, 5), '11', 'the PR chair and the uploader still do');
SELECT is(pg_temp.can(4, format('UPDATE photos SET held_for_person = false WHERE id = %L', pg_temp.photo(5)), true) || ' ' || pg_temp.held(5), '1 flagged true', 'nobody lifts it by hand');
SELECT is(pg_temp.can(4, format('UPDATE photos SET status = ''approved'' WHERE id = %L', pg_temp.photo(5))), 'P0001', 'and it can''t be approved');
SELECT is(pg_temp.can(4, format('UPDATE photos SET status = ''removed'' WHERE id = %L', pg_temp.photo(5)), true) || ' ' || pg_temp.held(5), '1 removed true', 'moving it to another mark keeps the hold');
SELECT is(pg_temp.can(4, format('UPDATE photos SET status = ''flagged'' WHERE id = %L', pg_temp.photo(5)), true) || pg_temp.opens(3, 5), '10', 'and back');
SELECT is(pg_temp.can(4, pg_temp.tag(6, 2, false), true) || ' ' || pg_temp.held(6), '1 removed false', 'taking the person off one photo lifts that one');
SELECT is(pg_temp.can(2, pg_temp.choose(2, false), true) || ' ' || pg_temp.held(5), '1 flagged false', 'and the person can take it back');
-- Listed for the first time on a photo that is already flagged.
SELECT pg_temp.can(2, pg_temp.choose(2, true), true);
SELECT is(pg_temp.can(4, pg_temp.tag(6, 2), true) || ' ' || pg_temp.held(6), '1 removed true', 'a photo they are added to after asking is held at once');

SELECT * FROM finish();
ROLLBACK;
