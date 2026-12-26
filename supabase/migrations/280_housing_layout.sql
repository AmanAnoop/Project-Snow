-- House builder (#261): a chapter's house drawn as floors on a grid, and
-- each room's place on it. It only adds to the room list: a chapter that never
-- draws keeps its rooms, assignments and rent exactly as they are. The screen
-- stays behind the house_builder switch.
--
-- housing_layouts      one row per chapter: the starting shape, how many floors
--                      and the grid size, and a revision that goes up with
--                      every change (the board checks it before saving).
-- housing_room_spots   one row per placed room: its floor and grid box. A room
--                      with no row is in the tray.
--
-- Members of the chapter can read both. Only someone with the housing
-- permission (manage_housing) can change them, as for rooms (migration 105).
-- Rooms on one floor can't overlap and must fit the grid; the database checks
-- this under a per-chapter lock so two editors can't both take a spot.

CREATE TABLE IF NOT EXISTS public.housing_layouts (
  org_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  template text NOT NULL DEFAULT 'blank'
    CHECK (template IN ('two_story', 'long_hallway', 'apartment', 'blank')),
  floors integer NOT NULL DEFAULT 1 CHECK (floors BETWEEN 1 AND 8),
  cols integer NOT NULL DEFAULT 12 CHECK (cols BETWEEN 4 AND 40),
  rows integer NOT NULL DEFAULT 8 CHECK (rows BETWEEN 4 AND 40),
  revision bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.housing_room_spots (
  room_id uuid PRIMARY KEY REFERENCES public.housing_rooms(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  floor integer NOT NULL CHECK (floor BETWEEN 1 AND 8),
  x integer NOT NULL CHECK (x >= 0),
  y integer NOT NULL CHECK (y >= 0),
  w integer NOT NULL CHECK (w BETWEEN 1 AND 40),
  h integer NOT NULL CHECK (h BETWEEN 1 AND 40),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_housing_room_spots_org_floor ON public.housing_room_spots(org_id, floor);

ALTER TABLE public.housing_layouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.housing_room_spots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS housing_layouts_select ON public.housing_layouts;
CREATE POLICY housing_layouts_select ON public.housing_layouts FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));
DROP POLICY IF EXISTS housing_layouts_insert ON public.housing_layouts;
CREATE POLICY housing_layouts_insert ON public.housing_layouts FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(org_id, 'manage_housing'));
DROP POLICY IF EXISTS housing_layouts_update ON public.housing_layouts;
CREATE POLICY housing_layouts_update ON public.housing_layouts FOR UPDATE TO authenticated
  USING (public.has_permission(org_id, 'manage_housing'))
  WITH CHECK (public.has_permission(org_id, 'manage_housing'));

DROP POLICY IF EXISTS housing_room_spots_select ON public.housing_room_spots;
CREATE POLICY housing_room_spots_select ON public.housing_room_spots FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));
DROP POLICY IF EXISTS housing_room_spots_insert ON public.housing_room_spots;
CREATE POLICY housing_room_spots_insert ON public.housing_room_spots FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(org_id, 'manage_housing'));
DROP POLICY IF EXISTS housing_room_spots_update ON public.housing_room_spots;
CREATE POLICY housing_room_spots_update ON public.housing_room_spots FOR UPDATE TO authenticated
  USING (public.has_permission(org_id, 'manage_housing'))
  WITH CHECK (public.has_permission(org_id, 'manage_housing'));
DROP POLICY IF EXISTS housing_room_spots_delete ON public.housing_room_spots;
CREATE POLICY housing_room_spots_delete ON public.housing_room_spots FOR DELETE TO authenticated
  USING (public.has_permission(org_id, 'manage_housing'));

REVOKE ALL ON public.housing_layouts, public.housing_room_spots FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.housing_layouts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.housing_room_spots TO authenticated;

-- Every change to a layout moves its revision on; the revision can't be set by hand.
CREATE OR REPLACE FUNCTION public.housing_layouts_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- The same lock as placing a room, so a shape change and a placement never interleave.
  PERFORM pg_advisory_xact_lock(hashtextextended('housing_layout:' || NEW.org_id::text, 0));
  IF TG_OP = 'INSERT' THEN
    NEW.revision := 0;
  ELSE
    NEW.org_id := OLD.org_id;
    NEW.revision := OLD.revision + 1;
    -- A smaller house can't leave a placed room outside it.
    IF EXISTS (
      SELECT 1 FROM public.housing_room_spots s
      WHERE s.org_id = NEW.org_id
        AND (s.floor > NEW.floors OR s.x + s.w > NEW.cols OR s.y + s.h > NEW.rows)
    ) THEN
      RAISE EXCEPTION 'A placed room would be outside the house. Move it first.' USING ERRCODE = '23514';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS housing_layouts_guard ON public.housing_layouts;
CREATE TRIGGER housing_layouts_guard BEFORE INSERT OR UPDATE ON public.housing_layouts
  FOR EACH ROW EXECUTE FUNCTION public.housing_layouts_guard();

-- A placed room belongs to the chapter, fits its grid and overlaps no other room.
CREATE OR REPLACE FUNCTION public.housing_room_spots_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  layout public.housing_layouts%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('housing_layout:' || NEW.org_id::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.housing_rooms r WHERE r.id = NEW.room_id AND r.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'That room is not in this chapter.' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO layout FROM public.housing_layouts WHERE org_id = NEW.org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Draw the house first.' USING ERRCODE = '23514';
  END IF;
  IF NEW.floor > layout.floors OR NEW.x + NEW.w > layout.cols OR NEW.y + NEW.h > layout.rows THEN
    RAISE EXCEPTION 'That room would be outside the house.' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.housing_room_spots o
    WHERE o.org_id = NEW.org_id AND o.floor = NEW.floor AND o.room_id <> NEW.room_id
      AND NEW.x < o.x + o.w AND o.x < NEW.x + NEW.w
      AND NEW.y < o.y + o.h AND o.y < NEW.y + NEW.h
  ) THEN
    RAISE EXCEPTION 'That spot overlaps another room.' USING ERRCODE = '23P01';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS housing_room_spots_guard ON public.housing_room_spots;
CREATE TRIGGER housing_room_spots_guard BEFORE INSERT OR UPDATE ON public.housing_room_spots
  FOR EACH ROW EXECUTE FUNCTION public.housing_room_spots_guard();

-- Any placed-room change (including a room deleted from the list) moves the
-- layout's revision on, so an open board learns its picture is stale.
CREATE OR REPLACE FUNCTION public.housing_room_spots_bump()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.housing_layouts SET revision = revision + 1
  WHERE org_id = COALESCE(NEW.org_id, OLD.org_id);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.housing_room_spots_bump() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.housing_layouts_guard(), public.housing_room_spots_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS housing_room_spots_bump ON public.housing_room_spots;
CREATE TRIGGER housing_room_spots_bump AFTER INSERT OR UPDATE OR DELETE ON public.housing_room_spots
  FOR EACH ROW EXECUTE FUNCTION public.housing_room_spots_bump();

-- Place, move or take back one room, only if the layout is still at the
-- revision the editor saw. Runs as the caller, so the rules above apply.
-- p_floor null takes the room back to the tray.
CREATE OR REPLACE FUNCTION public.place_housing_room(
  p_org_id uuid, p_room_id uuid, p_expected_revision bigint,
  p_floor integer, p_x integer, p_y integer, p_w integer, p_h integer
)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  current_revision bigint;
BEGIN
  IF NOT public.has_permission(p_org_id, 'manage_housing') THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('housing_layout:' || p_org_id::text, 0));
  -- Row lock as well: the compare and the save happen against one shape.
  SELECT revision INTO current_revision FROM public.housing_layouts WHERE org_id = p_org_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Draw the house first.' USING ERRCODE = '23514';
  END IF;
  IF current_revision <> p_expected_revision THEN
    RETURN jsonb_build_object('status', 'conflict', 'revision', current_revision);
  END IF;
  IF p_floor IS NULL THEN
    DELETE FROM public.housing_room_spots WHERE room_id = p_room_id AND org_id = p_org_id;
  ELSE
    INSERT INTO public.housing_room_spots (room_id, org_id, floor, x, y, w, h)
    VALUES (p_room_id, p_org_id, p_floor, p_x, p_y, p_w, p_h)
    ON CONFLICT (room_id) DO UPDATE
      SET floor = EXCLUDED.floor, x = EXCLUDED.x, y = EXCLUDED.y, w = EXCLUDED.w, h = EXCLUDED.h
      WHERE public.housing_room_spots.org_id = p_org_id;
  END IF;
  SELECT revision INTO current_revision FROM public.housing_layouts WHERE org_id = p_org_id;
  RETURN jsonb_build_object('status', 'saved', 'revision', current_revision);
END;
$$;
REVOKE ALL ON FUNCTION public.place_housing_room(uuid, uuid, bigint, integer, integer, integer, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.place_housing_room(uuid, uuid, bigint, integer, integer, integer, integer, integer) TO authenticated;
