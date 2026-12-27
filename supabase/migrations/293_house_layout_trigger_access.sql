-- 293: the house layout trigger functions (migration 280) run only from their
-- triggers, like every other one (migration 276). Nothing else changes.
-- Safe to run twice.
REVOKE ALL ON FUNCTION public.housing_layouts_guard(), public.housing_room_spots_guard() FROM PUBLIC, anon, authenticated;
