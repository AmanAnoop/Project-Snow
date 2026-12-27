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
SELECT pg_temp.signs(1, 'data:image/png;base64,x');
DELETE FROM sports_waivers WHERE member_id = 'a3291000-0000-0000-0000-000000000002';
SELECT is(left(pg_temp.confirm(1), 43), 'This player needs a signed travel authoriza', 'nor a signature whose waiver wasn''t recorded');

-- What the player changes on their own waiver never makes it cover more.
SELECT pg_temp.waiver('travel_authorization', 'completed', '2027-03-06');
SELECT is(pg_temp.act(2, $$UPDATE sports_waivers SET expires_at = '2030-01-01', status = 'completed', signed_at = now() WHERE waiver_type = 'travel_authorization'$$), '1', 'a player changes their own waiver');
SELECT is((SELECT expires_at::date::text FROM sports_waivers WHERE member_id = 'a3291000-0000-0000-0000-000000000002'), '2027-03-06', 'but not when it ends');
SELECT is(pg_temp.act(2, $$UPDATE sports_waivers SET expires_at = NULL WHERE waiver_type = 'travel_authorization'$$), '1', 'taking the end date off');
SELECT is(left(pg_temp.confirm(1), 43), 'This player needs a signed travel authoriza', 'has no effect either');
SELECT is(pg_temp.act(5, $$UPDATE sports_waivers SET expires_at = '2027-03-07' WHERE waiver_type = 'travel_authorization'$$), '1', 'an officer sets it');
SELECT is((SELECT expires_at::date::text FROM sports_waivers WHERE member_id = 'a3291000-0000-0000-0000-000000000002'), '2027-03-07', 'and it is kept');
SELECT pg_temp.waiver('travel_authorization', 'completed', '2027-03-06');
SELECT is(left(pg_temp.confirm(1), 43), 'This player needs a signed travel authoriza', 'nor one that ends before the team is back');
SELECT pg_temp.waiver('travel_authorization', 'completed', '2027-03-07');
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
