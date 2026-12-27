-- A waiver is signed by the player, or is a paper copy with the officer's name and its file (migration 330). Run with: supabase test db
-- People: 1 captain, 2 player, 3 another player, 4 suspended captain, 5 another team's captain, 6 member with a waivers seat, 7 social chair.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a3300000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p330-' || g || '@test.local' FROM generate_series(1, 7) g;
INSERT INTO profiles (id, full_name) SELECT ('a3300000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'Person ' || g FROM generate_series(1, 7) g
ON CONFLICT (id) DO UPDATE SET full_name = excluded.full_name;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a330aaaa-0000-0000-0000-000000000000', 'Rugby', 'club_sports', 'A330ONE1', 'a330-one'), ('a330bbbb-0000-0000-0000-000000000000', 'Rowing', 'club_sports', 'A330TWO2', 'a330-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT (o || '-0000-0000-0000-000000000000')::uuid, ('a3300000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, r, s::member_status
FROM (VALUES (1, 'a330aaaa', 'captain', 'active'), (2, 'a330aaaa', 'player', 'active'), (3, 'a330aaaa', 'player', 'active'), (4, 'a330aaaa', 'captain', 'suspended'),
  (5, 'a330bbbb', 'captain', 'active'), (6, 'a330aaaa', 'general_member', 'active'), (7, 'a330aaaa', 'social_chair', 'active')) AS p(n, o, r, s);
INSERT INTO member_profiles (id, org_id, user_id, full_name, email)
SELECT ('a3301000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, CASE n WHEN 5 THEN 'a330bbbb-0000-0000-0000-000000000000' ELSE 'a330aaaa-0000-0000-0000-000000000000' END::uuid,
  ('a3300000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'Person ' || n, 'm' || n || '@p330.test' FROM generate_series(1, 7) n;
INSERT INTO org_positions (id, org_id, key, title) VALUES ('a3302000-0000-0000-0000-000000000001', 'a330aaaa-0000-0000-0000-000000000000', 'p330_waivers', 'Waivers');
INSERT INTO position_permissions (position_id, permission) VALUES ('a3302000-0000-0000-0000-000000000001', 'manage_waivers');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES ('a330aaaa-0000-0000-0000-000000000000', 'a3302000-0000-0000-0000-000000000001', 'a3300000-0000-0000-0000-000000000006');

CREATE FUNCTION pg_temp.act_as(n int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3300000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
END;
$$;
-- Person n saves a completed waiver for a player: how it is marked, or the refusal's code.
CREATE FUNCTION pg_temp.save(n int, player int, kind text, file text DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM pg_temp.act_as(n);
  BEGIN
    INSERT INTO public.sports_waivers (org_id, member_id, waiver_type, status, document_url, source, recorded_by_name)
    VALUES ('a330aaaa-0000-0000-0000-000000000000', ('a3301000-0000-0000-0000-' || lpad(player::text, 12, '0'))::uuid, kind, 'completed',
      CASE WHEN file LIKE '/%' THEN file ELSE 'a330aaaa-0000-0000-0000-000000000000/' || file END, 'member', 'Someone else')
    ON CONFLICT (org_id, member_id, waiver_type) DO UPDATE SET status = excluded.status, document_url = excluded.document_url, signed_at = excluded.signed_at;
    v := 'saved';
  EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  RETURN v;
END;
$$;
CREATE FUNCTION pg_temp.mark(player int, kind text) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(source, 'unlabeled') || ' by ' || coalesce(recorded_by_name, 'nobody else') || coalesce(' ' || right(recorded_by::text, 1), '') FROM public.sports_waivers
  WHERE member_id = ('a3301000-0000-0000-0000-' || lpad(player::text, 12, '0'))::uuid AND waiver_type = kind;
$$;
CREATE FUNCTION pg_temp.upload(n int, file text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO storage.objects (bucket_id, name, owner, owner_id) VALUES ('documents', 'a330aaaa-0000-0000-0000-000000000000/' || file,
    ('a3300000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'a3300000-0000-0000-0000-' || lpad(n::text, 12, '0'));
$$;
SELECT pg_temp.upload(1, 'waivers/one.jpg'), pg_temp.upload(1, 'waivers/two.jpg'), pg_temp.upload(1, 'bylaws.pdf'), pg_temp.upload(6, 'waivers/seat.jpg'), pg_temp.upload(7, 'waivers/chair.jpg'), pg_temp.upload(3, 'waivers/player.jpg');

-- ── The player signs ─────────────────────────────────────────
SELECT is(pg_temp.save(2, 2, 'liability', '/forms/f/fill'), 'saved', 'a player signs their own');
SELECT is(pg_temp.mark(2, 'liability'), 'member by nobody else', 'marked as theirs, whatever name is sent');
SELECT is(pg_temp.save(2, 3, 'liability', NULL), '42501', 'a player can''t sign for a teammate');

-- ── An officer can't sign for them ───────────────────────────
SELECT is(pg_temp.save(1, 3, 'medical', f), '42501', 'the captain can''t record one ' || why) FROM (VALUES
  (NULL, 'without a file'), ('waivers/none.jpg', 'with a file that isn''t there'), ('bylaws.pdf', 'with some other file'), ('waivers/seat.jpg', 'with a file someone else uploaded'), ('/forms/f/fill', 'as if they had filled in the form')) AS t(f, why);
SELECT is(pg_temp.mark(3, 'medical'), NULL, 'and nothing is saved');
SELECT is(pg_temp.save(1, 3, 'medical', 'waivers/one.jpg'), 'saved', 'the captain records a paper copy with its file');
SELECT is(pg_temp.mark(3, 'medical'), 'paper by Person 1 1', 'marked as a paper copy, with the captain''s own name');
SELECT is(pg_temp.save(1, 2, 'medical', 'waivers/one.jpg'), '42501', 'one file is one waiver');
SELECT is(pg_temp.save(1, 2, 'liability', 'waivers/two.jpg'), '42501', 'a paper copy never replaces the player''s own signature');
SELECT is(pg_temp.mark(2, 'liability'), 'member by nobody else', 'which stays as it was');
SELECT is(pg_temp.save(6, 3, 'concussion', 'waivers/seat.jpg'), 'saved', 'a member with a waivers seat records one too');
SELECT is(pg_temp.mark(3, 'concussion'), 'paper by Person 6 6', 'under their name');
SELECT is(pg_temp.save(n, 3, 'driver_form', 'waivers/two.jpg'), '42501', who || ' can''t') FROM (VALUES (4, 'a suspended captain'), (5, 'another team''s captain'), (2, 'a teammate'), (0, 'someone signed out')) AS p(n, who);
SELECT is(pg_temp.save(1, 5, 'medical', 'waivers/two.jpg'), '42501', 'nor for a player of another team');

-- ── Changing one afterwards ──────────────────────────────────
SELECT pg_temp.act_as(1);
SELECT lives_ok($$UPDATE sports_waivers SET expires_at = '2027-06-01', source = 'member', recorded_by_name = 'Player' WHERE waiver_type = 'medical'$$, 'the captain sets when it ends');
SELECT throws_ok($$UPDATE sports_waivers SET member_id = 'a3301000-0000-0000-0000-000000000002' WHERE waiver_type = 'medical'$$, '42501', NULL, 'but can''t move it to another player');
RESET ROLE;
SELECT is(pg_temp.mark(3, 'medical'), 'paper by Person 1 1', 'and the mark stays');
-- Recorded yesterday (set by the server), so signing today is a new signature.
SELECT set_config('request.jwt.claims', '', true);
UPDATE sports_waivers SET signed_at = now() - interval '1 day' WHERE waiver_type = 'medical';
SELECT is(pg_temp.save(3, 3, 'medical', '/forms/f/fill'), 'saved', 'the player can still sign it themselves');
SELECT is(pg_temp.mark(3, 'medical'), 'member by nobody else', 'and then it is theirs');
SELECT is((SELECT document_url FROM sports_waivers WHERE waiver_type = 'medical' AND member_id = 'a3301000-0000-0000-0000-000000000003'), '/forms/f/fill', 'without the paper copy''s file');

-- ── One's own paper copy, and unrelated changes ──────────────
SELECT pg_temp.upload(1, 'waivers/own.jpg'), pg_temp.upload(1, 'waivers/newer.jpg');
SELECT is(pg_temp.save(1, 1, 'medical', 'waivers/own.jpg'), '42501', 'the captain can''t record a paper copy of their own waiver');
SELECT is(pg_temp.mark(1, 'medical'), NULL, 'and nothing is saved');
SELECT is(pg_temp.save(6, 1, 'medical', 'waivers/seat2.jpg'), '42501', 'nor does a file that isn''t there count');
SELECT pg_temp.upload(6, 'waivers/seat2.jpg');
SELECT is(pg_temp.save(6, 1, 'medical', 'waivers/seat2.jpg'), 'saved', 'someone else records the captain''s');
SELECT is(pg_temp.save(1, 1, 'medical', 'waivers/own.jpg'), '42501', 'which the captain can''t replace with their own copy');
SELECT pg_temp.act_as(1);
UPDATE sports_waivers SET expires_at = '2027-08-01', document_url = '/forms/f/fill', source = 'member' WHERE waiver_type = 'medical' AND member_id = 'a3301000-0000-0000-0000-000000000001';
RESET ROLE;
SELECT is(pg_temp.mark(1, 'medical'), 'paper by Person 6 6', 'the player''s own unrelated change keeps the mark');
SELECT is((SELECT document_url FROM sports_waivers WHERE waiver_type = 'medical' AND member_id = 'a3301000-0000-0000-0000-000000000001'), 'a330aaaa-0000-0000-0000-000000000000/waivers/seat2.jpg', 'and the file');
SELECT pg_temp.act_as(1);
UPDATE sports_waivers SET expires_at = '2027-07-01' WHERE waiver_type = 'concussion';
RESET ROLE;
SELECT is(pg_temp.mark(3, 'concussion') || ' ' || (SELECT expires_at::date FROM sports_waivers WHERE waiver_type = 'concussion'), 'paper by Person 6 6 2027-07-01', 'another officer sets only when it ends: it still says who recorded it');
SELECT is(pg_temp.save(1, 1, 'liability', '/forms/f/fill'), 'saved', 'the captain signs their own like anyone');
SELECT is(pg_temp.mark(1, 'liability'), 'member by nobody else', 'and it is theirs');
SELECT is(pg_temp.save(1, 3, 'driver_form', 'waivers/two.jpg') || ' ' || pg_temp.save(1, 3, 'driver_form', 'waivers/newer.jpg'), 'saved saved', 'an officer replaces a paper copy with a newer one');
SELECT is((SELECT document_url FROM sports_waivers WHERE waiver_type = 'driver_form') || ' ' || pg_temp.mark(3, 'driver_form'), 'a330aaaa-0000-0000-0000-000000000000/waivers/newer.jpg paper by Person 1 1', 'with the new file');
UPDATE storage.objects SET created_at = now() - interval '2 hours' WHERE name LIKE '%/waivers/%';
CREATE FUNCTION pg_temp.opens(n int, f text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v bigint;
BEGIN
  PERFORM pg_temp.act_as(n);
  SELECT count(*) INTO v FROM storage.objects WHERE name LIKE '%/waivers/' || f;
  RESET ROLE;
  RETURN v;
END;
$$;
SELECT is(pg_temp.opens(3, 'newer.jpg') || ' ' || pg_temp.opens(1, 'newer.jpg') || ' ' || pg_temp.opens(2, 'newer.jpg'), '1 1 0', 'the player and the captain open the new one, a teammate doesn''t');
SELECT is(pg_temp.opens(1, 'two.jpg') || ' ' || pg_temp.opens(3, 'two.jpg'), '0 0', 'nobody opens the replaced one, its uploader included');
DELETE FROM sports_waivers WHERE waiver_type = 'driver_form' OR member_id = 'a3301000-0000-0000-0000-000000000001';

-- ── Who reads the waiver and opens its file ──────────────────
CREATE FUNCTION pg_temp.sees(n int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM pg_temp.act_as(n);
  SELECT (SELECT count(*) FROM public.sports_waivers WHERE source = 'paper') || ' ' || (SELECT count(*) FROM storage.objects WHERE name LIKE '%/waivers/seat.jpg') INTO v;
  RESET ROLE;
  RETURN v;
END;
$$;
SELECT is(pg_temp.sees(n), wanted, who || ' sees the paper copy and its file: ' || wanted) FROM (VALUES
  (3, 'the player', '1 1'), (1, 'the captain', '1 1'), (6, 'the member with the seat', '1 1'), (7, 'an officer who reads reports', '1 1'),
  (2, 'a teammate', '0 0'), (5, 'another team''s captain', '0 0'), (0, 'someone signed out', '0 0')) AS p(n, who, wanted);
SELECT is(split_part(pg_temp.sees(4), ' ', 2), '0', 'a suspended captain can''t open it');
SELECT pg_temp.act_as(6);
UPDATE storage.objects SET name = 'a330aaaa-0000-0000-0000-000000000000/waivers/other.jpg' WHERE name LIKE '%/waivers/seat.jpg';
RESET ROLE;
SELECT is((SELECT count(*) FROM storage.objects WHERE name LIKE '%/waivers/seat.jpg'), 1::bigint, 'nobody swaps a recorded file');

SELECT * FROM finish();
ROLLBACK;
