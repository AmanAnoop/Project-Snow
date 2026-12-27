-- "Needs info" is a short thread (migration 304). Run with: supabase test db
-- People: 1 treasurer, 2 Sam (asks for money back), 3 general member, 4 social chair, 5 suspended treasurer, 6 another chapter's owner, 7 president.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a3020000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p302-' || g || '@test.local' FROM generate_series(1, 7) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a302aaaa-0000-0000-0000-000000000000', 'Chapter 302', 'fraternity', 'A302ONE1', 'a302-one'),
  ('a302bbbb-0000-0000-0000-000000000000', 'Other 302', 'fraternity', 'A302TWO2', 'a302-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 6 THEN 'a302bbbb-0000-0000-0000-000000000000' ELSE 'a302aaaa-0000-0000-0000-000000000000' END::uuid,
       ('a3020000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'treasurer', 'active'), (2, 'general_member', 'active'), (3, 'general_member', 'active'), (4, 'social_chair', 'active'), (5, 'treasurer', 'suspended'), (6, 'owner', 'active'), (7, 'president', 'active')) AS p(n, role, status);
INSERT INTO reimbursements (id, org_id, submitted_by, submitted_by_name, amount, category, description, receipt_url) VALUES
  ('a3024000-0000-0000-0000-000000000001', 'a302aaaa-0000-0000-0000-000000000000', 'a3020000-0000-0000-0000-000000000002', 'Sam', 20, 'Other', 'Tape', 'a302aaaa-0000-0000-0000-000000000000/receipts/a.jpg'),
  ('a3024000-0000-0000-0000-000000000002', 'a302aaaa-0000-0000-0000-000000000000', 'a3020000-0000-0000-0000-000000000002', 'Sam', 30, 'Other', 'Glue', NULL);

CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'a3020000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.answer(p_text text, p_key int, p_request int DEFAULT 1) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT reply_to_reimbursement(%L, %L, %L)', 'a3024000-0000-0000-0000-00000000000' || p_request, p_text, 'a3027000-0000-0000-0000-00000000000' || p_key);
$$;
CREATE FUNCTION pg_temp.thread() RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT string_agg(CASE WHEN from_requester THEN 'A:' ELSE 'Q:' END || body, ' / ' ORDER BY created_at, id) FROM public.reimbursement_messages WHERE reimbursement_id = 'a3024000-0000-0000-0000-000000000001';
$$;

SET LOCAL ROLE authenticated;
SELECT pg_temp.sign_in(2);
SELECT throws_ok(pg_temp.answer('Hello', 1), 'P0001', NULL, 'nothing to answer until someone asks');
SELECT pg_temp.sign_in(1);
UPDATE reimbursements SET status = 'needs_info', rejection_reason = 'Which store?' WHERE id = 'a3024000-0000-0000-0000-000000000001';
SELECT is(pg_temp.thread(), 'Q:Which store?', 'sending a request back starts the thread');
SELECT is((SELECT author_id FROM reimbursement_messages), 'a3020000-0000-0000-0000-000000000001'::uuid, 'with who asked');
SELECT throws_ok(pg_temp.answer('For Sam', 1), 'P0002', NULL, 'the treasurer can''t answer for Sam');

SELECT pg_temp.sign_in(2);
SELECT throws_ok(pg_temp.answer('  ', 1), '23514', NULL, 'an empty answer is refused');
SELECT throws_ok(pg_temp.answer(repeat('x', 1001), 1), '23514', NULL, 'and one that is too long');
SELECT is((SELECT status::text FROM reimbursements WHERE id = 'a3024000-0000-0000-0000-000000000001'), 'needs_info', 'and the request still waits');
SELECT lives_ok(pg_temp.answer('Target', 1), 'Sam answers');
SELECT is((SELECT status::text FROM reimbursements WHERE id = 'a3024000-0000-0000-0000-000000000001'), 'submitted', 'and it goes back for approval in the same step');
SELECT is((SELECT reply_to_reimbursement('a3024000-0000-0000-0000-000000000001', 'Target', 'a3027000-0000-0000-0000-000000000001')), '{"status": "submitted", "created": false, "edited": false}'::jsonb, 'the same answer sent again is not saved twice');
SELECT is((SELECT reply_to_reimbursement('a3024000-0000-0000-0000-000000000001', 'Target, downtown', 'a3027000-0000-0000-0000-000000000001')), '{"status": "submitted", "created": false, "edited": true}'::jsonb, 'and an edited one says the first was sent');
SELECT lives_ok(pg_temp.answer('On Main Street', 2), 'Sam can add to it while it waits for approval');
SELECT is(pg_temp.thread(), 'Q:Which store? / A:Target / A:On Main Street', 'the thread is in order');
RESET ROLE;
SELECT is((SELECT count(*) FROM notifications WHERE title = 'Answer on a reimbursement' AND org_id = 'a302aaaa-0000-0000-0000-000000000000' AND user_id = 'a3020000-0000-0000-0000-000000000001'), 2::bigint, 'the treasurer who asked hears of each');
SELECT is((SELECT count(*) FROM notifications WHERE title = 'Answer on a reimbursement' AND org_id = 'a302aaaa-0000-0000-0000-000000000000'), 2::bigint, 'and nobody else');

-- Who reads it.
CREATE FUNCTION pg_temp.sees(n int) RETURNS bigint LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.sign_in(n);
  RETURN (SELECT count(*) FROM reimbursement_messages);
END;
$$;
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.sees(n), want::bigint, format('person %s reads %s', n, want)) FROM (VALUES (1, 3), (2, 3), (3, 0), (4, 0), (5, 0), (6, 0), (7, 3)) AS v(n, want);
-- Nobody writes to it directly.
SELECT pg_temp.sign_in(1);
SELECT throws_ok($$INSERT INTO reimbursement_messages (org_id, reimbursement_id, body) VALUES ('a302aaaa-0000-0000-0000-000000000000', 'a3024000-0000-0000-0000-000000000001', 'x')$$, '42501', NULL, 'nobody adds a message directly');
SELECT throws_ok($$UPDATE reimbursement_messages SET body = 'x'$$, '42501', NULL, 'or changes one');
SELECT throws_ok($$DELETE FROM reimbursement_messages$$, '42501', NULL, 'or removes one');
SELECT pg_temp.sign_in(3);
SELECT throws_ok(pg_temp.answer('Me too', 3), 'P0002', NULL, 'another member can''t answer');
SELECT pg_temp.sign_in(6);
SELECT throws_ok(pg_temp.answer('Me too', 3), 'P0002', NULL, 'nor another chapter''s owner');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok(pg_temp.answer('Me too', 3), '42501', NULL, 'nor someone signed out');
SELECT throws_ok('SELECT 1 FROM reimbursement_messages', '42501', NULL, 'who can''t read it either');

-- A second question, then Sam is suspended.
SET LOCAL ROLE authenticated;
SELECT pg_temp.sign_in(7);
UPDATE reimbursements SET status = 'needs_info', rejection_reason = 'Is there a receipt?' WHERE id = 'a3024000-0000-0000-0000-000000000001';
SELECT is(pg_temp.thread(), 'Q:Which store? / A:Target / A:On Main Street / Q:Is there a receipt?', 'a second question joins the thread');
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
UPDATE org_members SET status = 'suspended' WHERE user_id = 'a3020000-0000-0000-0000-000000000002';
SET LOCAL ROLE authenticated;
SELECT pg_temp.sign_in(2);
SELECT throws_ok(pg_temp.answer('Yes', 4), 'P0002', NULL, 'a suspended person can''t answer');
SELECT is(pg_temp.sees(2), 0::bigint, 'or read it');
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
UPDATE org_members SET status = 'active' WHERE user_id = 'a3020000-0000-0000-0000-000000000002';
-- The president who asked has left: the people who manage payments hear of it.
UPDATE org_members SET status = 'removed' WHERE user_id = 'a3020000-0000-0000-0000-000000000007';
UPDATE reimbursement_messages SET author_id = 'a3020000-0000-0000-0000-000000000007' WHERE NOT from_requester;
SET LOCAL ROLE authenticated;
SELECT pg_temp.sign_in(2);
SELECT lives_ok(pg_temp.answer('Yes', 4), 'Sam answers again');
RESET ROLE;
SELECT is((SELECT count(*) FROM notifications WHERE title = 'Answer on a reimbursement' AND org_id = 'a302aaaa-0000-0000-0000-000000000000' AND user_id = 'a3020000-0000-0000-0000-000000000001'), 3::bigint, 'the treasurer hears when the one who asked has left');
SELECT is((SELECT count(*) FROM notifications WHERE title = 'Answer on a reimbursement' AND org_id = 'a302aaaa-0000-0000-0000-000000000000'), 3::bigint, 'and no one else');
-- The treasurer asks again, then changes role: whoever manages payments now hears, and they don't.
SELECT set_config('request.jwt.claims', '{}', true);
UPDATE org_members SET status = 'active', role = 'president' WHERE user_id = 'a3020000-0000-0000-0000-000000000007';
UPDATE reimbursement_messages SET author_id = 'a3020000-0000-0000-0000-000000000001' WHERE NOT from_requester;
UPDATE org_members SET role = 'general_member' WHERE user_id = 'a3020000-0000-0000-0000-000000000001';
DELETE FROM notifications WHERE org_id = 'a302aaaa-0000-0000-0000-000000000000';
SET LOCAL ROLE authenticated;
SELECT pg_temp.sign_in(2);
SELECT lives_ok(pg_temp.answer('One more thing', 6), 'Sam adds to the answer');
RESET ROLE;
SELECT is((SELECT string_agg(right(user_id::text, 1), ' ') FROM notifications WHERE title = 'Answer on a reimbursement' AND org_id = 'a302aaaa-0000-0000-0000-000000000000'), '7', 'only the president hears, not the former treasurer');
-- Not after it is decided.
SELECT set_config('request.jwt.claims', '{}', true);
UPDATE reimbursements SET status = 'rejected', rejection_reason = 'Not a chapter cost' WHERE id = 'a3024000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SELECT pg_temp.sign_in(2);
SELECT throws_ok(pg_temp.answer('Please', 5), 'P0001', NULL, 'a decided request can''t be answered');
RESET ROLE;
SELECT lives_ok($$DELETE FROM reimbursements WHERE id = 'a3024000-0000-0000-0000-000000000001'$$, 'a request can still be deleted');
SELECT is(pg_temp.thread(), NULL, 'with its thread');

SELECT * FROM finish();
ROLLBACK;
