-- A player is confirmed for a team trip only with a travel authorization and an emergency contact (migration 329). Run with: supabase test db
-- People: 1 travel coordinator, 2 player, 3 suspended travel coordinator, 4 another team's captain, 5 captain.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a3290000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p329-' || g || '@test.local' FROM generate_series(1, 5) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a329aaaa-0000-0000-0000-000000000000', 'Rugby', 'club_sports', 'A329ONE1', 'a329-one'), ('a329bbbb-0000-0000-0000-000000000000', 'Rowing', 'club_sports', 'A329TWO2', 'a329-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a329aaaa-0000-0000-0000-000000000000', 'a3290000-0000-0000-0000-000000000001', 'travel_coordinator', 'active'),
  ('a329aaaa-0000-0000-0000-000000000000', 'a3290000-0000-0000-0000-000000000002', 'player', 'active'),
  ('a329aaaa-0000-0000-0000-000000000000', 'a3290000-0000-0000-0000-000000000003', 'travel_coordinator', 'suspended'),
  ('a329bbbb-0000-0000-0000-000000000000', 'a3290000-0000-0000-0000-000000000004', 'captain', 'active'),
  ('a329aaaa-0000-0000-0000-000000000000', 'a3290000-0000-0000-0000-000000000005', 'captain', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('a3291000-0000-0000-0000-000000000002', 'a329aaaa-0000-0000-0000-000000000000', 'a3290000-0000-0000-0000-000000000002', 'Pat', 'pat@p329.test'),
  ('a3291000-0000-0000-0000-000000000004', 'a329bbbb-0000-0000-0000-000000000000', 'a3290000-0000-0000-0000-000000000004', 'Other', 'other@p329.test');
INSERT INTO sports_travel_trips (id, org_id, title, departure_date, return_date) VALUES
  ('a3292000-0000-0000-0000-000000000001', 'a329aaaa-0000-0000-0000-000000000000', 'Regionals', '2027-03-05', '2027-03-07'),
  ('a3292000-0000-0000-0000-000000000002', 'a329aaaa-0000-0000-0000-000000000000', 'Nationals', '2027-05-05', '2027-05-07');
INSERT INTO sports_travel_roster (trip_id, member_id) VALUES ('a3292000-0000-0000-0000-000000000001', 'a3291000-0000-0000-0000-000000000002'), ('a3292000-0000-0000-0000-000000000002', 'a3291000-0000-0000-0000-000000000002');

-- Person n's statement: rows changed, or the refusal in words.
CREATE FUNCTION pg_temp.act(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int; v text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3290000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v := v_rows::text;
  EXCEPTION WHEN check_violation THEN v := SQLERRM; WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  -- What the test itself writes next comes from the server, not this person.
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END;
$$;
CREATE FUNCTION pg_temp.confirm(n int, trip int DEFAULT 1) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.act(n, format('UPDATE sports_travel_roster SET confirmed = true WHERE trip_id = %L', 'a3292000-0000-0000-0000-00000000000' || trip));
$$;
CREATE FUNCTION pg_temp.contact(p_name text, p_phone text) RETURNS void LANGUAGE sql AS $$
  UPDATE public.member_profiles SET emergency_contact_name = p_name, emergency_contact_phone = p_phone WHERE id = 'a3291000-0000-0000-0000-000000000002';
$$;
CREATE FUNCTION pg_temp.waiver(p_type text, p_status text, p_expires date) RETURNS void LANGUAGE sql AS $$
  DELETE FROM public.sports_waivers WHERE member_id = 'a3291000-0000-0000-0000-000000000002';
  INSERT INTO public.sports_waivers (org_id, member_id, waiver_type, status, signed_at, expires_at) VALUES ('a329aaaa-0000-0000-0000-000000000000', 'a3291000-0000-0000-0000-000000000002', p_type, p_status::public.waiver_status, CASE p_status WHEN 'completed' THEN now() END, p_expires);
$$;
-- The team's forms, and what a player signs.
INSERT INTO forms (id, org_id, title, type, fields) VALUES
  ('a3293000-0000-0000-0000-000000000001', 'a329aaaa-0000-0000-0000-000000000000', 'Travel', 'travel_authorization', '[]'),
  ('a3293000-0000-0000-0000-000000000002', 'a329aaaa-0000-0000-0000-000000000000', 'Liability', 'liability', '[]'),
  ('a3293000-0000-0000-0000-000000000003', 'a329bbbb-0000-0000-0000-000000000000', 'Their travel', 'travel_authorization', '[]');
CREATE FUNCTION pg_temp.signs(p_form int, p_signature text) RETURNS void LANGUAGE sql AS $$
  DELETE FROM public.form_responses WHERE member_id = 'a3291000-0000-0000-0000-000000000002';
  INSERT INTO public.form_responses (form_id, member_id, responses, signature) VALUES (('a3293000-0000-0000-0000-00000000000' || p_form)::uuid, 'a3291000-0000-0000-0000-000000000002', '{}', p_signature);
$$;

SELECT is(pg_temp.confirm(1), 'This player needs a signed travel authorization and an emergency contact before they can be confirmed.', 'neither: both are named');
SELECT pg_temp.contact('Sam', '555-0100');
SELECT is(pg_temp.confirm(1), 'This player needs a signed travel authorization that covers the trip before they can be confirmed.', 'a contact alone is not enough');
SELECT pg_temp.waiver('liability', 'completed', NULL);
SELECT is(left(pg_temp.confirm(1), 43), 'This player needs a signed travel authoriza', 'another kind of waiver doesn''t count');
SELECT pg_temp.waiver('travel_authorization', 'missing', NULL);
SELECT is(left(pg_temp.confirm(1), 43), 'This player needs a signed travel authoriza', 'nor one that isn''t signed');
SELECT pg_temp.waiver('travel_authorization', 'completed', NULL);
SELECT is(left(pg_temp.confirm(1), 43), 'This player needs a signed travel authoriza', 'nor one marked complete with no signature behind it');
SELECT pg_temp.signs(1, NULL);
SELECT is(left(pg_temp.confirm(1), 43), 'This player needs a signed travel authoriza', 'nor answers without a signature');
SELECT pg_temp.signs(1, '  ');
SELECT is(left(pg_temp.confirm(1), 43), 'This player needs a signed travel authoriza', 'or a blank one');
SELECT pg_temp.signs(2, 'data:image/png;base64,x');
SELECT is(left(pg_temp.confirm(1), 43), 'This player needs a signed travel authoriza', 'nor a signature on another form');
SELECT pg_temp.signs(3, 'data:image/png;base64,x');
SELECT is(left(pg_temp.confirm(1), 43), 'This player needs a signed travel authoriza', 'nor on another team''s');
DELETE FROM sports_waivers WHERE member_id = 'a3291000-0000-0000-0000-000000000002';
SELECT pg_temp.signs(1, 'data:image/png;base64,x');
SELECT is(left(pg_temp.confirm(1), 43), 'This player needs a signed travel authoriza', 'nor a signature whose waiver wasn''t recorded');

-- ── The player signs, the way the app saves it ───────────────
CREATE FUNCTION pg_temp.answer(p_ago interval DEFAULT '0') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.form_responses (form_id, member_id, responses, signature, submitted_at) VALUES ('a3293000-0000-0000-0000-000000000001', 'a3291000-0000-0000-0000-000000000002', '{}', 'data:image/png;base64,x', clock_timestamp() - p_ago) $$;
CREATE FUNCTION pg_temp.saves() RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.act(2, $q$INSERT INTO sports_waivers (org_id, member_id, waiver_type, status, signed_at, document_url)
    VALUES ('a329aaaa-0000-0000-0000-000000000000', 'a3291000-0000-0000-0000-000000000002', 'travel_authorization', 'completed', now(), '/forms/a3293000-0000-0000-0000-000000000001/fill')
    ON CONFLICT (org_id, member_id, waiver_type) DO UPDATE SET status = excluded.status, signed_at = excluded.signed_at, document_url = excluded.document_url$q$) $$;
CREATE FUNCTION pg_temp.officer(p_set text) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.act(5, 'UPDATE sports_waivers SET ' || p_set || ' WHERE waiver_type = ''travel_authorization''') $$;
CREATE FUNCTION pg_temp.ends(p date) RETURNS void LANGUAGE sql AS $$ UPDATE public.sports_waivers SET expires_at = p WHERE waiver_type = 'travel_authorization' $$;
CREATE FUNCTION pg_temp.covers(p_through date) RETURNS boolean LANGUAGE sql AS $$ SELECT public.has_signed_travel_authorization('a329aaaa-0000-0000-0000-000000000000', 'a3291000-0000-0000-0000-000000000002', p_through) $$;
CREATE FUNCTION pg_temp.bound() RETURNS text LANGUAGE sql AS $$
  SELECT w.status || ' ' || coalesce((w.expires_at AT TIME ZONE 'UTC')::date::text, 'no end') || ' ' || CASE WHEN w.form_response_id = (SELECT id FROM public.form_responses WHERE member_id = w.member_id ORDER BY submitted_at DESC LIMIT 1) THEN 'newest answer' ELSE 'an older answer' END
  FROM public.sports_waivers w WHERE w.waiver_type = 'travel_authorization' $$;
DELETE FROM form_responses;
SELECT is(pg_temp.saves(), '42501', 'completing it without signing the form is refused');
SELECT is((SELECT count(*) FROM sports_waivers WHERE waiver_type = 'travel_authorization'), 0::bigint, 'and nothing is saved');
INSERT INTO form_responses (form_id, member_id, responses, signature) VALUES ('a3293000-0000-0000-0000-000000000001', 'a3291000-0000-0000-0000-000000000002', '{}', '  ');
SELECT is(pg_temp.saves(), '42501', 'so is a blank signature');
DELETE FROM form_responses;
SELECT pg_temp.answer('1 hour');
SELECT is(pg_temp.saves() || ' ' || pg_temp.bound(), '1 completed no end newest answer', 'signed, it is tied to that answer');
SELECT is(pg_temp.covers('2027-03-07'), true, 'and covers the trip');

-- ── When it ends ─────────────────────────────────────────────
SELECT is(pg_temp.officer('expires_at = ''2027-03-06'''), '1', 'an officer sets when it ends');
SELECT is(pg_temp.covers('2027-03-07'), false, 'so it no longer covers the last day of the trip');
SELECT is(pg_temp.act(2, $$UPDATE sports_waivers SET expires_at = '2030-01-01', signed_at = now(), form_response_id = NULL WHERE waiver_type = 'travel_authorization'$$), '1', 'the player''s own change');
SELECT is(pg_temp.saves() || ' ' || pg_temp.bound(), '1 completed 2027-03-06 newest answer', 'or saving it again with the same answer, moves nothing');
SELECT is(pg_temp.act(2, $$DELETE FROM sports_waivers WHERE waiver_type = 'travel_authorization'$$), '1', 'removing it');
SELECT is(pg_temp.saves(), '42501', 'and making it again with the same answer doesn''t work');
SELECT is((SELECT count(*) FROM form_responses WHERE superseded_at IS NULL), 0::bigint, 'the form is to do again');
SELECT pg_temp.answer('50 minutes');
SELECT is(pg_temp.saves() || ' ' || pg_temp.bound(), '1 completed no end newest answer', 'a fresh signature does');

SELECT pg_temp.ends(current_date - 3);
SELECT is(pg_temp.covers(current_date - 5), false, 'one that ended is no good for any trip, before the nightly job too');
SELECT is(pg_temp.officer('expires_at = ''2030-01-01'''), '42501', 'an officer can''t stretch one that ended');
SELECT is(pg_temp.saves() || ' ' || pg_temp.bound(), '1 completed ' || (current_date - 3) || ' newest answer', 'nor does the same answer renew it');
SELECT pg_temp.answer('40 minutes');
SELECT is(pg_temp.bound() LIKE '%an older answer', true, 'signing again counts once it is saved');
UPDATE sports_waivers SET signed_at = now() - interval '45 minutes' WHERE waiver_type = 'travel_authorization';
SELECT is(pg_temp.saves() || ' ' || pg_temp.bound(), '1 completed no end newest answer', 'with the new answer');
SELECT is((SELECT count(*) FROM form_responses WHERE superseded_at IS NULL), 1::bigint, 'and only that one counts');

-- ── Taken back by an officer ─────────────────────────────────
SELECT is(pg_temp.officer('status = ''missing'''), '1', 'an officer takes it back');
SELECT is(pg_temp.saves(), '42501', 'the player can''t complete it again without signing');
SELECT is(pg_temp.act(2, $$DELETE FROM sports_waivers WHERE waiver_type = 'travel_authorization'$$) || pg_temp.saves(), '142501', 'removing and making it again included');
SELECT pg_temp.answer('10 minutes');
SELECT is(pg_temp.saves(), '1', 'a fresh signature is saved');
SELECT is(pg_temp.covers('2027-03-07'), true, 'and counts');
SELECT pg_temp.ends('2027-03-06');
SELECT is(left(pg_temp.confirm(1), 43), 'This player needs a signed travel authoriza', 'one that ends before the team is back doesn''t confirm anyone');
SELECT pg_temp.ends('2027-03-07');
SELECT pg_temp.contact('Sam', '  ');
SELECT is(pg_temp.confirm(1), 'This player needs an emergency contact, with a phone number, before they can be confirmed.', 'a name without a number is not a contact');
SELECT pg_temp.contact(NULL, '555-0100');
SELECT is(pg_temp.confirm(5), 'This player needs an emergency contact, with a phone number, before they can be confirmed.', 'nor a number without a name, for the captain either');
SELECT pg_temp.contact('Sam', '555-0100');
SELECT is(pg_temp.confirm(2), '0', 'a player can''t confirm themselves');
SELECT is(pg_temp.confirm(3), '0', 'nor can a suspended travel coordinator');
SELECT is(pg_temp.confirm(4), '0', 'nor another team''s captain');
SELECT ok(pg_temp.confirm(0) IN ('0', '42501'), 'nor someone signed out');
SELECT is(pg_temp.confirm(1), '1', 'with both, the travel coordinator confirms them');

-- Moving a confirmation around, and what stays.
SELECT is(left(pg_temp.act(1, $$UPDATE sports_travel_roster SET trip_id = 'a3292000-0000-0000-0000-000000000002' WHERE trip_id = 'a3292000-0000-0000-0000-000000000001'$$), 43), 'This player needs a signed travel authoriza', 'a confirmation can''t move to a trip the waiver doesn''t cover');
SELECT pg_temp.contact(NULL, NULL);
SELECT is(pg_temp.act(1, $$UPDATE sports_travel_roster SET hotel_assignment = '12', confirmed = true WHERE trip_id = 'a3292000-0000-0000-0000-000000000001'$$), '1', 'someone already confirmed can still get a room');
SELECT is(pg_temp.act(1, $$UPDATE sports_travel_roster SET confirmed = false WHERE trip_id = 'a3292000-0000-0000-0000-000000000001'$$), '1', 'and be unconfirmed');
SELECT is(pg_temp.confirm(1), 'This player needs an emergency contact, with a phone number, before they can be confirmed.', 'but not confirmed again without a contact');
SELECT is(pg_temp.act(1, $$UPDATE sports_travel_roster SET is_driver = true WHERE trip_id = 'a3292000-0000-0000-0000-000000000001'$$), '1', 'the rest of the roster needs neither');
DELETE FROM sports_travel_roster WHERE trip_id = 'a3292000-0000-0000-0000-000000000001';
SELECT is(pg_temp.act(1, $$INSERT INTO sports_travel_roster (trip_id, member_id, confirmed) VALUES ('a3292000-0000-0000-0000-000000000001', 'a3291000-0000-0000-0000-000000000002', true)$$), 'This player needs an emergency contact, with a phone number, before they can be confirmed.', 'or added as confirmed');
SELECT is(pg_temp.act(1, $$INSERT INTO sports_travel_roster (trip_id, member_id, confirmed) VALUES ('a3292000-0000-0000-0000-000000000001', 'a3291000-0000-0000-0000-000000000004', true)$$), 'This player isn''t on the team''s roster.', 'another team''s player can''t be confirmed');

SELECT * FROM finish();
ROLLBACK;
