-- Bid votes are run by whoever manages recruitment (migration 313). Run with: supabase test db
-- People: 1 owner, 2 president, 3 recruitment chair, 4 social chair, 5 general member, 6 suspended recruitment chair, 7 removed member, 8 another chapter's owner,
-- 9 general member with a "manage recruitment" seat, 10 the same with a "view recruitment" seat.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) SELECT ('a3130000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p313-' || g || '@test.local' FROM generate_series(1, 10) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a313aaaa-0000-0000-0000-000000000000', 'Chapter 313', 'fraternity', 'A313ONE1', 'a313-one'), ('a313bbbb-0000-0000-0000-000000000000', 'Other 313', 'fraternity', 'A313TWO2', 'a313-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 8 THEN 'a313bbbb-0000-0000-0000-000000000000' ELSE 'a313aaaa-0000-0000-0000-000000000000' END::uuid, ('a3130000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'owner', 'active'), (2, 'president', 'active'), (3, 'recruitment_chair', 'active'), (4, 'social_chair', 'active'), (5, 'general_member', 'active'), (6, 'recruitment_chair', 'suspended'), (7, 'general_member', 'removed'),
  (8, 'owner', 'active'), (9, 'general_member', 'active'), (10, 'general_member', 'active')) AS p(n, role, status);
INSERT INTO org_positions (id, org_id, key, title) VALUES
  ('a3133000-0000-0000-0000-000000000009', 'a313aaaa-0000-0000-0000-000000000000', 'p313_manage', 'Rush lead'), ('a3133000-0000-0000-0000-000000000010', 'a313aaaa-0000-0000-0000-000000000000', 'p313_view', 'Rush helper');
INSERT INTO position_permissions (position_id, permission) VALUES ('a3133000-0000-0000-0000-000000000009', 'manage_recruitment'), ('a3133000-0000-0000-0000-000000000010', 'view_recruitment');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES
  ('a313aaaa-0000-0000-0000-000000000000', 'a3133000-0000-0000-0000-000000000009', 'a3130000-0000-0000-0000-000000000009'), ('a313aaaa-0000-0000-0000-000000000000', 'a3133000-0000-0000-0000-000000000010', 'a3130000-0000-0000-0000-000000000010');
INSERT INTO pnm_leads (id, org_id, full_name) SELECT ('a3134000-0000-0000-0000-00000000000' || g)::uuid, 'a313aaaa-0000-0000-0000-000000000000', 'Recruit ' || g FROM generate_series(1, 3) g;
-- Vote 1 is open to members, vote 2 is closed.
INSERT INTO pnm_bid_votes (id, org_id, pnm_id, opened_by) VALUES
  ('a3135000-0000-0000-0000-000000000001', 'a313aaaa-0000-0000-0000-000000000000', 'a3134000-0000-0000-0000-000000000001', 'a3130000-0000-0000-0000-000000000003'),
  ('a3135000-0000-0000-0000-000000000002', 'a313aaaa-0000-0000-0000-000000000000', 'a3134000-0000-0000-0000-000000000002', 'a3130000-0000-0000-0000-000000000003');
UPDATE pnm_bid_votes SET status = 'closed', outcome = 'passed' WHERE id = 'a3135000-0000-0000-0000-000000000002';
INSERT INTO pnm_bid_ballots (org_id, vote_id, voter_id, choice) VALUES ('a313aaaa-0000-0000-0000-000000000000', 'a3135000-0000-0000-0000-000000000001', 'a3130000-0000-0000-0000-000000000005', 'yes');

-- Runs s as person n (null is signed out) and puts everything back: 'yes' or 'no'.
CREATE FUNCTION pg_temp.can(n int, s text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n IS NULL THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3130000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  BEGIN
    EXECUTE s;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = CASE WHEN v_rows > 0 THEN 'yes' ELSE 'no' END;
  EXCEPTION
    WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM;
    WHEN insufficient_privilege OR no_data_found THEN RETURN 'no';
  END;
END;
$$;
CREATE TEMP TABLE acts (what text, s text, who int[]);
INSERT INTO acts VALUES
  ('opens a vote', $s$INSERT INTO pnm_bid_votes (org_id, pnm_id, opened_by) VALUES ('a313aaaa-0000-0000-0000-000000000000', 'a3134000-0000-0000-0000-000000000003', auth.uid())$s$, '{1,2,3,9}'),
  ('closes a vote', $s$UPDATE pnm_bid_votes SET status = 'closed', outcome = 'failed' WHERE id = 'a3135000-0000-0000-0000-000000000001'$s$, '{1,2,3,9}'),
  ('sees the counts', $s$SELECT * FROM pnm_bid_vote_counts('a3135000-0000-0000-0000-000000000001')$s$, '{1,2,3,9}'),
  ('sees a closed vote', $s$SELECT 1 FROM pnm_bid_votes WHERE status = 'closed'$s$, '{1,2,3,9}'),
  ('sees an open vote', $s$SELECT 1 FROM pnm_bid_votes WHERE status = 'open'$s$, '{1,2,3,4,5,9,10}'),
  ('reads who voted what', $s$SELECT 1 FROM pnm_bid_ballots WHERE voter_id <> auth.uid()$s$, '{}'),
  ('opens a vote in someone else''s name', $s$INSERT INTO pnm_bid_votes (org_id, pnm_id, opened_by) VALUES ('a313aaaa-0000-0000-0000-000000000000', 'a3134000-0000-0000-0000-000000000003', 'a3130000-0000-0000-0000-000000000005')$s$, '{}');
GRANT SELECT ON acts TO authenticated, anon;

SET LOCAL ROLE authenticated;
SELECT is(pg_temp.can(n, s), CASE WHEN n = ANY (who) THEN 'yes' ELSE 'no' END, format('person %s %s', n, what)) FROM acts, generate_series(1, 10) n ORDER BY what, n;
SET LOCAL ROLE anon;
SELECT is(pg_temp.can(NULL, s), 'no', 'a signed-out person never ' || what) FROM acts;

RESET ROLE;
SELECT is((SELECT string_agg(role, ' ' ORDER BY role) FROM role_permissions WHERE permission = 'manage_recruitment'), 'owner president recruitment_chair', 'the same three roles as before');
SELECT is((SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'pnm_bid_votes' AND coalesce(qual, '') || coalesce(with_check, '') ~ 'org_role_in'), 0::bigint, 'no rule on bid votes names roles');

SELECT * FROM finish();
ROLLBACK;
