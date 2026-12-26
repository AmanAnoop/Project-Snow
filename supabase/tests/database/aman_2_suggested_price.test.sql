-- Suggested price per person on an event (migration 270): who can save it,
-- who can read it, and which amounts are allowed.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) VALUES
  ('a2700000-0000-0000-0000-000000000001', 'social-270@test.local'),
  ('a2700000-0000-0000-0000-000000000002', 'member-270@test.local'),
  ('a2700000-0000-0000-0000-000000000003', 'suspended-270@test.local'),
  ('a2700000-0000-0000-0000-000000000004', 'other-270@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a270aaaa-0000-0000-0000-000000000000', 'Price chapter', 'fraternity', 'A2PRICE1', 'a2-price-one'),
  ('a270bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A2PRICE2', 'a2-price-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a270aaaa-0000-0000-0000-000000000000', 'a2700000-0000-0000-0000-000000000001', 'social_chair', 'active'),
  ('a270aaaa-0000-0000-0000-000000000000', 'a2700000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a270aaaa-0000-0000-0000-000000000000', 'a2700000-0000-0000-0000-000000000003', 'social_chair', 'suspended'),
  ('a270bbbb-0000-0000-0000-000000000000', 'a2700000-0000-0000-0000-000000000004', 'owner', 'active');

SET LOCAL ROLE authenticated;

-- ── The social chair saves it ───────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a2700000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT lives_ok($$INSERT INTO events (id, org_id, title, type, starts_at, status, created_by, suggested_price) VALUES
  ('a2730000-0000-0000-0000-000000000001', 'a270aaaa-0000-0000-0000-000000000000', 'Philanthropy dinner', 'philanthropy', now() + interval '3 days', 'upcoming', 'a2700000-0000-0000-0000-000000000001', 24.5)$$,
  'the social chair saves an event with a suggested price');
SELECT is((SELECT suggested_price FROM events WHERE id = 'a2730000-0000-0000-0000-000000000001'), 24.50::numeric, 'the price is there on the next read');
SELECT throws_ok($$UPDATE events SET suggested_price = -1 WHERE id = 'a2730000-0000-0000-0000-000000000001'$$, '23514', NULL, 'a price cannot be below zero');
SELECT throws_ok($$UPDATE events SET suggested_price = 100001 WHERE id = 'a2730000-0000-0000-0000-000000000001'$$, '23514', NULL, 'a price cannot be over the limit');
SELECT lives_ok($$UPDATE events SET suggested_price = 0 WHERE id = 'a2730000-0000-0000-0000-000000000001'$$, 'free is allowed');
SELECT lives_ok($$UPDATE events SET suggested_price = NULL WHERE id = 'a2730000-0000-0000-0000-000000000001'$$, 'the price can be removed');
SELECT lives_ok($$UPDATE events SET suggested_price = 30 WHERE id = 'a2730000-0000-0000-0000-000000000001'$$, 'the price can be changed');

-- ── A plain member reads it and cannot change it ────────────
SELECT set_config('request.jwt.claims', '{"sub":"a2700000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT suggested_price FROM events WHERE id = 'a2730000-0000-0000-0000-000000000001'), 30::numeric, 'a member sees the price');
UPDATE events SET suggested_price = 1 WHERE id = 'a2730000-0000-0000-0000-000000000001';

-- ── The edit route asks for this permission ─────────────────
SELECT ok(NOT public.has_permission('a270aaaa-0000-0000-0000-000000000000', 'manage_events'), 'a member may not edit events');
SELECT set_config('request.jwt.claims', '{"sub":"a2700000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT ok(NOT public.has_permission('a270aaaa-0000-0000-0000-000000000000', 'manage_events'), 'nor may a suspended social chair');

-- ── Another chapter and signed-out people get nothing ───────
SELECT set_config('request.jwt.claims', '{"sub":"a2700000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM events WHERE id = 'a2730000-0000-0000-0000-000000000001'), 0::bigint, 'another chapter does not see the event');
UPDATE events SET suggested_price = 3 WHERE id = 'a2730000-0000-0000-0000-000000000001';

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT is((SELECT count(*) FROM events WHERE id = 'a2730000-0000-0000-0000-000000000001'), 0::bigint, 'a signed-out person does not see the event');

RESET ROLE;
SELECT is((SELECT suggested_price FROM events WHERE id = 'a2730000-0000-0000-0000-000000000001'), 30::numeric, 'none of them changed the price');

SELECT * FROM finish();
ROLLBACK;
