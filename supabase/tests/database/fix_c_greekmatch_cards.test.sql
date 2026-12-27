-- Other people are seen only as cards (migration 314).
-- People: 1 looks; 2 hides their chapter; 3 shows their full name.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('c3110000-0000-0000-0000-00000000000' || g)::uuid, 'gm311-' || g || '@test.local' FROM generate_series(1, 3) g;
INSERT INTO profiles (id, full_name)
SELECT ('c3110000-0000-0000-0000-00000000000' || g)::uuid, 'Sample Person ' || g FROM generate_series(1, 3) g
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('c311aaaa-0000-0000-0000-000000000000', 'Card chapter', 'fraternity', 'C311ONE1', 'c311-one', '{"platform_modules":{"greekmatch":true}}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT 'c311aaaa-0000-0000-0000-000000000000', ('c3110000-0000-0000-0000-00000000000' || g)::uuid, 'general_member', 'active' FROM generate_series(1, 3) g;
INSERT INTO greekmatch_birthdates (user_id, birth_date)
SELECT ('c3110000-0000-0000-0000-00000000000' || g)::uuid, current_date - interval '21 years' FROM generate_series(1, 3) g;
INSERT INTO greekmatch_profiles (user_id, org_id, display_name, show_org_name, show_full_name)
SELECT ('c3110000-0000-0000-0000-00000000000' || g)::uuid, 'c311aaaa-0000-0000-0000-000000000000', 'P' || g, g <> 2, g = 3
FROM generate_series(1, 3) g;

-- One campus and open choices, so these checks are about something else.
UPDATE organizations SET campus = 'Sample U' WHERE invite_code LIKE 'C311%';
UPDATE greekmatch_profiles SET same_org_ok = true, interested_in = '{everyone}';

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c3110000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM greekmatch_profiles), 1::bigint, 'only your own row can be read');
SELECT is((SELECT count(*) FROM greekmatch_cards()), 2::bigint, 'others come as cards');
SELECT is((SELECT org_name FROM greekmatch_cards() WHERE user_id = 'c3110000-0000-0000-0000-000000000002'), NULL, 'a hidden chapter is not sent');
SELECT is((SELECT display_name FROM greekmatch_cards() WHERE user_id = 'c3110000-0000-0000-0000-000000000002'), 'P2', 'nor a hidden name');
SELECT is((SELECT display_name FROM greekmatch_cards() WHERE user_id = 'c3110000-0000-0000-0000-000000000003'), 'Sample Person 3', 'a shown full name is');
SELECT is((SELECT count(*) FROM greekmatch_cards(NULL, 1)), 1::bigint, 'a page at a time');
INSERT INTO greekmatch_interactions (actor_id, target_id, action)
VALUES (auth.uid(), 'c3110000-0000-0000-0000-000000000002', 'pass');
SELECT is((SELECT user_id FROM greekmatch_cards(NULL, 1)), 'c3110000-0000-0000-0000-000000000003'::uuid,
  'people already answered are left out before the page is cut');
SELECT is((SELECT count(*) FROM greekmatch_cards(ARRAY['c3110000-0000-0000-0000-000000000002']::uuid[])), 0::bigint,
  'asking by id shows nobody you are not matched with');
RESET ROLE;
INSERT INTO greekmatch_matches (user_a_id, user_b_id) VALUES ('c3110000-0000-0000-0000-000000000001', 'c3110000-0000-0000-0000-000000000002');
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM greekmatch_cards(ARRAY['c3110000-0000-0000-0000-000000000002']::uuid[])), 1::bigint, 'but a match can still be shown');
RESET ROLE;
-- No one signed in: this is the database's own change.
SELECT set_config('request.jwt.claims', '', true);
UPDATE greekmatch_matches SET user_b_unmatched = true WHERE user_a_id = 'c3110000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM greekmatch_cards(ARRAY['c3110000-0000-0000-0000-000000000002']::uuid[])), 0::bigint,
  'and not once either has unmatched');
-- A birthday since the profile was last saved.
RESET ROLE;
UPDATE greekmatch_birthdates SET birth_date = current_date - interval '22 years' WHERE user_id = 'c3110000-0000-0000-0000-000000000003';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c3110000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT age FROM greekmatch_cards() WHERE user_id = 'c3110000-0000-0000-0000-000000000003'), 22,
  'the age is worked out when the card is read');

SELECT * FROM finish();
ROLLBACK;
