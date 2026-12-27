-- A reimbursement needs a receipt, never its own requester, and two different people above the chapter's limit,
-- through direct requests (migrations 087 and 318). Run with: supabase test db
-- People: 1 treasurer, 2 president, 3 member, 4 suspended treasurer, 5 another chapter's owner, 6 vice president, 7 an old treasurer.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a3180000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p318-' || g || '@test.local' FROM generate_series(1, 7) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('a318aaaa-0000-0000-0000-000000000000', 'Two people', 'fraternity', 'A318ONE1', 'a318-one', '{"reimbursement_exec_threshold": 100}'),
  ('a318bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A318TWO2', 'a318-two', '{}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT 'a318aaaa-0000-0000-0000-000000000000', ('a3180000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, r, s::member_status
FROM (VALUES (1, 'treasurer', 'active'), (2, 'president', 'active'), (3, 'general_member', 'active'), (4, 'treasurer', 'suspended'), (6, 'vice_president', 'active'), (7, 'treasurer', 'active')) AS p(n, r, s);
INSERT INTO org_members (org_id, user_id, role, status) VALUES ('a318bbbb-0000-0000-0000-000000000000', 'a3180000-0000-0000-0000-000000000005', 'owner', 'active');

-- Runs a statement as a person (0 is signed out). Answers how many rows it changed, or the refusal's code.
CREATE FUNCTION pg_temp.can(n integer, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows integer; v_out text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3180000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_out := v_rows::text;
  EXCEPTION WHEN OTHERS THEN v_out := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v_out;
END;
$$;
-- A new request, as it is the moment it is sent: number, who asks, amount, receipt or none.
CREATE FUNCTION pg_temp.ask(id integer, who integer, amount numeric, receipt text) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.can(who, format('INSERT INTO reimbursements (id, org_id, submitted_by, amount, category, description, status, receipt_url) VALUES (%L, %L, %L, %s, %L, %L, %L, %L)',
    'a3181000-0000-0000-0000-' || lpad(id::text, 12, '0'), 'a318aaaa-0000-0000-0000-000000000000', 'a3180000-0000-0000-0000-' || lpad(who::text, 12, '0'), amount, 'other', 'Request ' || id, 'submitted', receipt));
$$;
CREATE FUNCTION pg_temp.edit(who integer, id integer, p_set text) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.can(who, format('UPDATE reimbursements SET %s WHERE id = %L', p_set, 'a3181000-0000-0000-0000-' || lpad(id::text, 12, '0')));
$$;
CREATE FUNCTION pg_temp.state(id integer) RETURNS text LANGUAGE sql AS $$
  SELECT status::text || ' t' || coalesce(right(treasurer_approved_by::text, 1), '-') || ' p' || coalesce(right(president_approved_by::text, 1), '-')
  FROM reimbursements WHERE reimbursements.id = ('a3181000-0000-0000-0000-' || lpad($1::text, 12, '0'))::uuid;
$$;
CREATE TEMP TABLE step (treasurer text, president text);
INSERT INTO step VALUES ('treasurer_approved_at = now()', 'president_approved_at = now()');

-- ── Below the limit: one officer, a receipt ──────────────────
SELECT is(pg_temp.ask(1, 3, 100, 'r.jpg'), '1', 'a member asks for the limit exactly');
SELECT is((SELECT approval_threshold FROM reimbursements WHERE description = 'Request 1'), 100::numeric, 'the request keeps the chapter''s limit');
SELECT is(pg_temp.edit(1, 1, treasurer || ', status = ''approved'''), '1', 'the treasurer alone approves it') FROM step;
SELECT is(pg_temp.edit(1, 1, 'status = ''paid'', paid_at = now()'), '1', 'and marks it paid');

-- ── Above the limit: two different people ────────────────────
SELECT is(pg_temp.ask(2, 3, 100.01, 'r.jpg'), '1', 'a member asks for one cent more');
SELECT is(pg_temp.edit(1, 2, treasurer || ', status = ''approved'''), '23514', 'the treasurer alone is not enough') FROM step;
SELECT is(pg_temp.edit(1, 2, 'status = ''approved'''), '23514', 'no approval at all is not enough');
SELECT is(pg_temp.edit(1, 2, treasurer || ', ' || president || ', status = ''approved'''), '42501', 'the treasurer can''t give the president''s approval') FROM step;
SELECT is(pg_temp.edit(2, 2, treasurer || ', ' || president || ', status = ''approved'''), '42501', 'the president can''t give both at once') FROM step;
SELECT is(pg_temp.edit(2, 2, treasurer), '1', 'the president gives the first approval') FROM step;
SELECT is(pg_temp.edit(2, 2, president || ', status = ''approved'''), '42501', 'and can''t give the second one too') FROM step;
SELECT is(pg_temp.state(2), 'submitted t2 p-', 'so the request still waits for a second person');
SELECT is(pg_temp.edit(2, 2, 'status = ''paid'', paid_at = now()'), '23514', 'and can''t be paid');

SELECT is(pg_temp.ask(3, 3, 900, 'r.jpg'), '1', 'another large request');
SELECT is(pg_temp.edit(1, 3, treasurer), '1', 'the treasurer approves first') FROM step;
SELECT is(pg_temp.edit(2, 3, president || ', status = ''approved'''), '1', 'then the president') FROM step;
SELECT is(pg_temp.state(3), 'approved t1 p2', 'and both are recorded');
SELECT is(pg_temp.edit(1, 3, 'amount = 9000'), '23514', 'the amount no longer changes');
SELECT is(pg_temp.edit(6, 3, 'status = ''paid'', paid_at = now()'), '1', 'a third officer pays it');

-- ── What the rule compares stays as recorded ─────────────────
SELECT is(pg_temp.ask(4, 3, 900, 'r.jpg'), '1', 'a third large request');
SELECT is(pg_temp.edit(1, 4, 'approval_threshold = 5000'), '42501', 'an officer can''t change the limit it was sent under');
SELECT is(pg_temp.edit(1, 4, 'approval_threshold = 5000, ' || treasurer || ', status = ''approved'''), '42501', 'nor while approving it') FROM step;
SELECT is(pg_temp.edit(3, 4, 'approval_threshold = 5000'), '42501', 'nor can the requester');
SELECT is(pg_temp.edit(1, 4, 'submitted_by = ''a3180000-0000-0000-0000-000000000006'''), '42501', 'nobody changes who asked');
SELECT is(pg_temp.edit(2, 4, treasurer), '1', 'the president approves it as the first person') FROM step;
SELECT is(pg_temp.edit(2, 4, 'treasurer_approved_by = ''a3180000-0000-0000-0000-000000000001'''), '42501', 'an approval can''t be moved to someone else');
SELECT is(pg_temp.edit(2, 4, 'treasurer_approved_by = NULL'), '42501', 'or left without a name');
SELECT is(pg_temp.edit(2, 4, 'treasurer_approved_by = NULL, ' || president || ', status = ''approved'''), '42501', 'or renamed while giving the second one') FROM step;
SELECT is(pg_temp.state(4), 'submitted t2 p-', 'it still needs a second person');
SELECT is(pg_temp.edit(1, 4, 'status = ''needs_info'''), '1', 'sending it back');
SELECT is(pg_temp.state(4), 'needs_info t- p-', 'clears the approvals');
SELECT is(pg_temp.edit(3, 4, 'status = ''submitted'', amount = 800'), '1', 'the member sends it again');
SELECT is(pg_temp.edit(7, 4, treasurer), '1', 'and a treasurer approves it') FROM step;
SELECT is(pg_temp.edit(2, 4, 'notes = ''Seen'''), '1', 'an officer can still add a note');
DELETE FROM auth.users WHERE id = 'a3180000-0000-0000-0000-000000000007';
SELECT is(pg_temp.state(4), 'submitted t- p-', 'a deleted account leaves the approval without a name');

-- ── Approved and paid requests keep their record ─────────────
SELECT is(pg_temp.ask(9, 3, 900, 'r.jpg'), '1', 'a large request');
SELECT is(pg_temp.edit(1, 9, treasurer), '1', 'the treasurer approves') FROM step;
CREATE FUNCTION pg_temp.saved() RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(' ', treasurer_approved_at, treasurer_approved_by, president_approved_at, president_approved_by, receipt_url)
  FROM reimbursements WHERE id = 'a3181000-0000-0000-0000-000000000009';
$$;
CREATE TEMP TABLE attempt (change text, what text);
INSERT INTO attempt VALUES
  ('treasurer_approved_at = NULL', 'clear the treasurer''s approval'),
  ('treasurer_approved_at = NULL, treasurer_approved_by = NULL', 'clear it with the name'),
  ('treasurer_approved_at = now() - interval ''1 day''', 'change when it was given'),
  ('president_approved_at = NULL, president_approved_by = NULL', 'clear the president''s approval'),
  ('president_approved_by = ''a3180000-0000-0000-0000-000000000006''', 'move it to someone else'),
  ('receipt_url = NULL', 'take the receipt off'),
  ('receipt_url = ''other.jpg''', 'swap the receipt'),
  ('status = ''submitted'', treasurer_approved_at = NULL, president_approved_at = NULL', 'reopen it without its approvals');
SELECT is(pg_temp.edit(6, 9, 'treasurer_approved_at = NULL'), '42501', 'one approval can''t be cleared while it waits for the other');
SELECT is(pg_temp.edit(2, 9, president || ', status = ''approved'''), '1', 'the president approves') FROM step;
CREATE TEMP TABLE kept AS SELECT pg_temp.saved() AS r;
SELECT is(pg_temp.edit(6, 9, change), '42501', 'approved: an officer can''t ' || what) FROM attempt;
SELECT is(pg_temp.saved(), r, 'so the approved request is as it was') FROM kept;
SELECT is(pg_temp.edit(6, 9, 'status = ''paid'', paid_at = now(), receipt_url = NULL'), '42501', 'paying it can''t drop the receipt');
SELECT is(pg_temp.edit(6, 9, 'status = ''paid'', paid_at = now(), treasurer_approved_at = NULL, president_approved_at = NULL'), '42501', 'or the approvals');
SELECT is(pg_temp.edit(6, 9, 'status = ''paid'', paid_at = now()'), '1', 'it is paid');
SELECT is(pg_temp.edit(6, 9, change), '42501', 'paid: an officer can''t ' || what) FROM attempt;
SELECT is(pg_temp.edit(6, 9, 'status = ''' || s || ''''), '42501', 'a paid request can''t go back to ' || s) FROM unnest(ARRAY['needs_info', 'rejected', 'submitted', 'approved']) AS s;
SELECT is(pg_temp.saved(), r, 'so the paid request is as it was') FROM kept;
SELECT is(pg_temp.ask(10, 3, 900, 'r.jpg'), '1', 'another large request');
SELECT is(pg_temp.edit(1, 10, treasurer), '1', 'approved once') FROM step;
SELECT is(pg_temp.edit(2, 10, president || ', status = ''approved'''), '1', 'and twice') FROM step;
SELECT is(pg_temp.edit(1, 10, 'status = ''rejected'', rejection_reason = ''Wrong event'''), '1', 'can still be rejected before it is paid');
SELECT is(pg_temp.state(10), 'rejected t- p-', 'which clears both approvals');

-- ── A receipt, and never the requester ───────────────────────
SELECT is(pg_temp.ask(5, 3, 20, NULL), '1', 'a request without a receipt');
SELECT is(pg_temp.edit(1, 5, treasurer || ', status = ''approved'''), '23514', 'can''t be approved') FROM step;
SELECT is(pg_temp.ask(6, 1, 20, 'r.jpg'), '1', 'the treasurer asks for money');
SELECT is(pg_temp.edit(1, 6, treasurer || ', status = ''approved'''), '42501', 'and can''t approve it') FROM step;
SELECT is(pg_temp.ask(7, 2, 900, 'r.jpg'), '1', 'the president asks for a large amount');
SELECT is(pg_temp.edit(1, 7, treasurer), '1', 'the treasurer approves') FROM step;
SELECT is(pg_temp.edit(2, 7, president || ', status = ''approved'''), '42501', 'the president can''t be the second person') FROM step;
SELECT is(pg_temp.can(3, 'INSERT INTO reimbursements (org_id, submitted_by, amount, category, description, status, treasurer_approved_at) VALUES (''a318aaaa-0000-0000-0000-000000000000'', ''a3180000-0000-0000-0000-000000000003'', 5, ''other'', ''Ready made'', ''submitted'', now())'), '42501', 'a request can''t arrive already approved');

-- ── Everyone else ────────────────────────────────────────────
SELECT is(pg_temp.ask(8, 3, 20, 'r.jpg'), '1', 'a small request with a receipt');
SELECT is(pg_temp.edit(3, 8, treasurer || ', status = ''approved'''), '42501', 'its requester can''t approve it') FROM step;
SELECT is(pg_temp.edit(n, 8, treasurer || ', status = ''approved'''), '0', who || ' changes nothing')
FROM step, (VALUES (4, 'a suspended treasurer'), (5, 'another chapter''s owner')) AS p(n, who);
SELECT ok(pg_temp.edit(0, 8, treasurer || ', status = ''approved''') IN ('0', '42501'), 'nor does someone signed out') FROM step;
SELECT is(pg_temp.state(8), 'submitted t- p-', 'the request is untouched');
SELECT ok(NOT has_function_privilege('authenticated', 'public.reimbursements_keep_approval_facts()', 'EXECUTE'), 'the check itself can''t be called');

SELECT * FROM finish();
ROLLBACK;
