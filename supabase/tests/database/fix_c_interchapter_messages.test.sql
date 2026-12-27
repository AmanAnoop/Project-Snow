-- Messages between two chapters (migration 334).
-- People: 1 A social chair, 2 B social chair, 3 A member, 4 B member, 5 C owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

CREATE FUNCTION pg_temp.person(n int) RETURNS uuid LANGUAGE sql AS $$
  SELECT ('c3850000-0000-0000-0000-00000000000' || n)::uuid;
$$;
CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(n), 'role', 'authenticated')::text, true);
$$;
INSERT INTO auth.users (id, email) SELECT pg_temp.person(g), 'p385-' || g || '@test.local' FROM generate_series(1, 5) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('c385aaaa-0000-0000-0000-000000000000', 'Chapter A', 'fraternity', 'C385AAA1', 'c385-a'),
  ('c385bbbb-0000-0000-0000-000000000000', 'Chapter B', 'sorority', 'C385BBB2', 'c385-b'),
  ('c385cccc-0000-0000-0000-000000000000', 'Chapter C', 'fraternity', 'C385CCC3', 'c385-c');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('c385aaaa-0000-0000-0000-000000000000', pg_temp.person(1), 'social_chair', 'active'),
  ('c385bbbb-0000-0000-0000-000000000000', pg_temp.person(2), 'social_chair', 'active'),
  ('c385aaaa-0000-0000-0000-000000000000', pg_temp.person(3), 'general_member', 'active'),
  ('c385bbbb-0000-0000-0000-000000000000', pg_temp.person(4), 'general_member', 'active'),
  ('c385cccc-0000-0000-0000-000000000000', pg_temp.person(5), 'owner', 'active');

CREATE FUNCTION pg_temp.send(sender_org text, to_org text, thread text, words text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.messages (org_id, recipient_org_id, thread_id, body, audience)
  VALUES (('c385' || repeat(sender_org, 4) || '-0000-0000-0000-000000000000')::uuid,
    ('c385' || repeat(to_org, 4) || '-0000-0000-0000-000000000000')::uuid, thread, words, 'interchapter');
$$;
CREATE FUNCTION pg_temp.thread(x text, y text) RETURNS text LANGUAGE sql AS $$
  SELECT 'interchapter:c385' || repeat(x, 4) || '-0000-0000-0000-000000000000:c385' || repeat(y, 4) || '-0000-0000-0000-000000000000';
$$;

SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT lives_ok($$SELECT pg_temp.send('a', 'b', pg_temp.thread('a', 'b'), 'from A')$$, 'A''s social chair writes to B');
DO $$ BEGIN PERFORM pg_temp.sign_in(2); END $$;
SELECT lives_ok($$SELECT pg_temp.send('b', 'a', pg_temp.thread('a', 'b'), 'from B')$$, 'and B answers');
SELECT is((SELECT count(*) FROM messages WHERE thread_id = pg_temp.thread('a', 'b')), 2::bigint, 'B reads both sides');
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT is((SELECT count(*) FROM messages WHERE thread_id = pg_temp.thread('a', 'b')), 2::bigint, 'so does A');
DO $$ BEGIN PERFORM pg_temp.sign_in(4); END $$;
SELECT is((SELECT count(*) FROM messages WHERE body = 'from A'), 0::bigint, 'a B member does not read what A sent');
SELECT throws_ok($$SELECT pg_temp.send('b', 'a', pg_temp.thread('a', 'b'), 'x')$$, '42501', NULL, 'and cannot write to another chapter');
DO $$ BEGIN PERFORM pg_temp.sign_in(5); END $$;
SELECT is((SELECT count(*) FROM messages WHERE thread_id = pg_temp.thread('a', 'b')), 0::bigint, 'a third chapter reads nothing');
SELECT throws_ok($$SELECT pg_temp.send('c', 'a', pg_temp.thread('a', 'b'), 'x')$$, '42501', NULL, 'and cannot write into their thread');
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT throws_ok($$SELECT pg_temp.send('b', 'a', pg_temp.thread('a', 'b'), 'x')$$, '42501', NULL, 'nobody writes as the other chapter');

SELECT * FROM finish();
ROLLBACK;
