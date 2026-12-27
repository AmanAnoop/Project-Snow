-- 372: the last short role lists in the routes become permissions (#319). Needs 371.
-- Every role keeps the access it has today, and nobody gains any.
--
--   post_to_feed                 post a photo to the chapter feed: every officer role
--                                and the tryout coordinator, as before
--   record_waivers               record a paper copy a player signed, next to manage_waivers
--   change_invite_code           owner, president and advisor. The trigger from 063 still
--                                holds the same line in the database (is_org_admin).
--   change_reimbursement_limit   owner and president. The trigger from 095 still holds it.
--   edit_interests               edit another member's interests
-- All of them come from a role only. Safe to run twice.
INSERT INTO public.permissions (key, label, sensitive, delegable) VALUES
  ('post_to_feed', 'Post photos to the chapter feed', true, false),
  ('record_waivers', 'Record paper waivers for players', true, false),
  ('change_invite_code', 'Change the invite code', true, false),
  ('change_reimbursement_limit', 'Change the reimbursement limit', true, false),
  ('edit_interests', 'Edit the interests of other members', true, false)
ON CONFLICT (key) DO UPDATE
  SET label = excluded.label, sensitive = excluded.sensitive, delegable = excluded.delegable;

INSERT INTO public.role_permissions (role, permission)
SELECT role, unnest(grants)
FROM (VALUES
  ('owner', ARRAY['post_to_feed', 'record_waivers', 'change_invite_code', 'change_reimbursement_limit', 'edit_interests']::text[]),
  ('president', ARRAY['post_to_feed', 'record_waivers', 'change_invite_code', 'change_reimbursement_limit', 'edit_interests']::text[]),
  ('vice_president', ARRAY['post_to_feed', 'record_waivers', 'edit_interests']::text[]),
  ('treasurer', ARRAY['post_to_feed', 'record_waivers']::text[]),
  ('secretary', ARRAY['post_to_feed', 'record_waivers', 'edit_interests']::text[]),
  ('social_chair', ARRAY['post_to_feed']::text[]),
  ('recruitment_chair', ARRAY['post_to_feed', 'edit_interests']::text[]),
  ('risk_manager', ARRAY['post_to_feed', 'record_waivers']::text[]),
  ('philanthropy_chair', ARRAY['post_to_feed']::text[]),
  ('alumni_chair', ARRAY['post_to_feed']::text[]),
  ('nme_chair', ARRAY['post_to_feed']::text[]),
  ('standards_chair', ARRAY['post_to_feed']::text[]),
  ('pr_chair', ARRAY['post_to_feed']::text[]),
  ('advisor', ARRAY['post_to_feed', 'change_invite_code']::text[]),
  ('captain', ARRAY['post_to_feed', 'record_waivers']::text[]),
  ('co_captain', ARRAY['post_to_feed']::text[]),
  ('coach', ARRAY['post_to_feed', 'record_waivers']::text[]),
  ('travel_coordinator', ARRAY['post_to_feed']::text[]),
  ('equipment_manager', ARRAY['post_to_feed']::text[]),
  ('safety_officer', ARRAY['post_to_feed']::text[]),
  ('tryout_coordinator', ARRAY['post_to_feed']::text[])
) AS mapping(role, grants)
ON CONFLICT DO NOTHING;
