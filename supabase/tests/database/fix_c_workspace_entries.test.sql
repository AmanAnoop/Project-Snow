-- Shared workspace rows (migration 341). 1 is A's social chair, 2 is B's, 3 an A member.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('c3880000-0000-0000-0000-00000000000' || g)::uuid, 'p388-' || g || '@test.local' FROM generate_series(1, 3) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('c388aaaa-0000-0000-0000-000000000000', 'Chapter A', 'fraternity', 'C388AAA1', 'c388-a'),
  ('c388bbbb-0000-0000-0000-000000000000', 'Chapter B', 'sorority', 'C388BBB2', 'c388-b');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('c388aaaa-0000-0000-0000-000000000000', 'c3880000-0000-0000-0000-000000000001', 'social_chair', 'active'),
  ('c388bbbb-0000-0000-0000-000000000000', 'c3880000-0000-0000-0000-000000000002', 'social_chair', 'active'),
  ('c388aaaa-0000-0000-0000-000000000000', 'c3880000-0000-0000-0000-000000000003', 'general_member', 'active');
INSERT INTO interchapter_proposals (id, proposing_org_id, target_org_id, event_name, status) VALUES
  ('c3881000-0000-0000-0000-000000000001', 'c388aaaa-0000-0000-0000-000000000000', 'c388bbbb-0000-0000-0000-000000000000', 'Mixer', 'accepted');
INSERT INTO interchapter_workspaces (id, proposal_id, org_ids, title) VALUES
  ('c3882000-0000-0000-0000-000000000001', 'c3881000-0000-0000-0000-000000000001',
   ARRAY['c388aaaa-0000-0000-0000-000000000000', 'c388bbbb-0000-0000-0000-000000000000']::uuid[], 'Mixer');

CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'c3880000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.add(words text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.interchapter_workspace_entries (workspace_id, kind, data)
  VALUES ('c3882000-0000-0000-0000-000000000001', 'task', jsonb_build_object('title', words));
$$;

SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT lives_ok($$SELECT pg_temp.add('from A')$$, 'A adds a task');
DO $$ BEGIN PERFORM pg_temp.sign_in(2); END $$;
SELECT lives_ok($$SELECT pg_temp.add('from B')$$, 'B adds one');
SELECT is((SELECT count(*) FROM interchapter_workspace_entries), 2::bigint, 'and both are there');
SELECT lives_ok($$UPDATE interchapter_workspace_entries SET done = true WHERE data ->> 'title' = 'from A'$$, 'B ticks A''s task');
SELECT throws_ok($$UPDATE interchapter_workspace_entries SET data = '{}'$$, '42501', NULL, 'nobody rewrites a row');
SELECT throws_ok($$DELETE FROM interchapter_workspace_entries$$, '42501', NULL, 'or removes one');
SELECT throws_ok($$INSERT INTO interchapter_workspace_entries (workspace_id, kind, created_by)
  VALUES ('c3882000-0000-0000-0000-000000000001', 'task', 'c3880000-0000-0000-0000-000000000001')$$, '42501', NULL, 'or adds one as someone else');
-- ── A chat message: both places or neither ───────────────────
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT lives_ok($$SELECT send_workspace_message('c3882000-0000-0000-0000-000000000001', 'Sam', 'hello')$$, 'A sends a message');
SELECT is((SELECT count(*) FROM interchapter_workspace_entries WHERE kind = 'message'), 1::bigint, 'one in the workspace');
SELECT is((SELECT count(*) FROM messages WHERE body = '[Workspace: Mixer] hello' AND org_id = 'c388aaaa-0000-0000-0000-000000000000'
  AND recipient_org_id = 'c388bbbb-0000-0000-0000-000000000000'), 1::bigint, 'and one in the thread, from A to B');
RESET ROLE;
-- Make the second write fail.
CREATE FUNCTION pg_temp.refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'down'; END; $$;
CREATE TRIGGER refuse_messages BEFORE INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION pg_temp.refuse();
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT send_workspace_message('c3882000-0000-0000-0000-000000000001', 'Sam', 'again')$$, 'P0001', 'down', 'the thread write fails');
SELECT is((SELECT count(*) FROM interchapter_workspace_entries WHERE kind = 'message'), 1::bigint, 'so the workspace has nothing new either');
RESET ROLE;
DROP TRIGGER refuse_messages ON public.messages;
SET LOCAL ROLE authenticated;
SELECT lives_ok($$SELECT send_workspace_message('c3882000-0000-0000-0000-000000000001', 'Sam', 'again')$$, 'trying again works');
SELECT is((SELECT count(*) FROM messages WHERE body = '[Workspace: Mixer] again'), 1::bigint, 'and leaves one');

DO $$ BEGIN PERFORM pg_temp.sign_in(3); END $$;
SELECT throws_ok($$SELECT send_workspace_message('c3882000-0000-0000-0000-000000000001', 'Sam', 'x')$$, 'P0002', NULL, 'a member without the job cannot send');
SELECT is((SELECT count(*) FROM interchapter_workspace_entries), 0::bigint, 'a member without the job sees nothing');
SELECT throws_ok($$SELECT pg_temp.add('x')$$, '42501', NULL, 'and adds nothing');

SELECT * FROM finish();
ROLLBACK;
