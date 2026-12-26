import { NextResponse } from "next/server";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { houseBuilderEnabled } from "@/lib/board/access";
import { HOUSE_TEMPLATES, placementProblem, shapeProblem, type HouseShape, type RoomBox } from "@/lib/board/house-layout";
import { canManageHousing } from "@/lib/housing-access";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * The drawn house for the house builder (#261, migration 280). Behind the
 * house_builder switch: with it off this answers 404 and the room list is
 * all there is. Members read the layout; only housing officers change it,
 * and the database checks both again.
 */

const OFF = "The house builder isn't turned on for this chapter.";

type LayoutRow = { template: HouseShape["template"]; floors: number; cols: number; rows: number; revision: number };
type SpotRow = RoomBox & { room_id: string };

async function switchOn(orgId: string): Promise<boolean> {
  const service = await createServiceClient();
  const { data } = await service.from("organizations").select("settings").eq("id", orgId).maybeSingle();
  return houseBuilderEnabled(service, data?.settings ?? {});
}

async function snapshot(supabase: SupabaseClient, orgId: string) {
  const [{ data: layout, error: layoutError }, { data: spots, error: spotsError }] = await Promise.all([
    supabase.from("housing_layouts").select("template, floors, cols, rows, revision").eq("org_id", orgId).maybeSingle(),
    supabase.from("housing_room_spots").select("room_id, floor, x, y, w, h").eq("org_id", orgId),
  ]);
  if (layoutError || spotsError) return null;
  return {
    layout: (layout as LayoutRow | null) ?? null,
    spots: ((spots ?? []) as SpotRow[]).map((s) => ({ roomId: s.room_id, floor: s.floor, x: s.x, y: s.y, w: s.w, h: s.h })),
  };
}

export const GET = orgRoute(
  { query: z.object({ org_id: uuid }) },
  async ({ supabase, orgId, role }) => {
    if (!(await switchOn(orgId))) return jsonError(OFF, 404);
    const snap = await snapshot(supabase, orgId);
    if (!snap) return jsonError("Couldn't load the house. Try again.", 500);
    return NextResponse.json({ ...snap, canEdit: canManageHousing(role) });
  },
);

const cells = z.number().int();

/** Draw the house, or change its shape. `expectedRevision` is required once it exists. */
export const PUT = orgRoute(
  {
    body: z.object({
      orgId: uuid,
      template: z.enum(HOUSE_TEMPLATES),
      floors: cells,
      cols: cells,
      rows: cells,
      expectedRevision: z.number().int().min(0).optional(),
    }),
  },
  async ({ supabase, orgId, role, body }) => {
    if (!canManageHousing(role)) return jsonError("Only housing officers can change the house.", 403);
    if (!(await switchOn(orgId))) return jsonError(OFF, 404);
    const problem = shapeProblem(body);
    if (problem) return jsonError(problem, 400);
    const shape = { template: body.template, floors: body.floors, cols: body.cols, rows: body.rows };

    const current = await snapshot(supabase, orgId);
    if (!current) return jsonError("Couldn't load the house. Try again.", 500);
    if (!current.layout) {
      const { error } = await supabase.from("housing_layouts").insert({ org_id: orgId, ...shape });
      // Someone else drew it first: send back what's there.
      if (error?.code === "23505") return NextResponse.json({ status: "conflict", ...(await snapshot(supabase, orgId)) }, { status: 409 });
      if (error) return jsonError("Couldn't save the house. Try again.", 500);
    } else {
      if (body.expectedRevision == null || body.expectedRevision !== current.layout.revision) {
        return NextResponse.json({ status: "conflict", ...current }, { status: 409 });
      }
      const { data, error } = await supabase
        .from("housing_layouts")
        .update(shape)
        .eq("org_id", orgId)
        .eq("revision", body.expectedRevision)
        .select("revision");
      if (error?.code === "23514") return jsonError("A placed room would be outside the house. Move it first.", 409);
      if (error) return jsonError("Couldn't save the house. Try again.", 500);
      if (!data?.length) return NextResponse.json({ status: "conflict", ...(await snapshot(supabase, orgId)) }, { status: 409 });
    }
    return NextResponse.json({ status: "saved", ...(await snapshot(supabase, orgId)) });
  },
);

/** Place, move or take back one room. `box: null` puts it back in the tray. */
export const POST = orgRoute(
  {
    body: z.object({
      orgId: uuid,
      roomId: uuid,
      expectedRevision: z.number().int().min(0),
      box: z.object({ floor: cells, x: cells, y: cells, w: cells, h: cells }).nullable(),
    }),
  },
  async ({ supabase, orgId, role, body }) => {
    if (!canManageHousing(role)) return jsonError("Only housing officers can move rooms.", 403);
    if (!(await switchOn(orgId))) return jsonError(OFF, 404);

    const current = await snapshot(supabase, orgId);
    if (!current) return jsonError("Couldn't load the house. Try again.", 500);
    if (!current.layout) return jsonError("Draw the house first.", 400);
    // An editor with an old picture gets the current one back first.
    if (current.layout.revision !== body.expectedRevision) {
      return NextResponse.json({ status: "conflict", ...current }, { status: 409 });
    }
    if (body.box) {
      const others = current.spots.filter((s) => s.roomId !== body.roomId);
      const problem = placementProblem(current.layout, body.box, others);
      if (problem) return NextResponse.json({ status: "failed", error: problem }, { status: 409 });
    }

    const b = body.box;
    const { data, error } = await supabase.rpc("place_housing_room", {
      p_org_id: orgId,
      p_room_id: body.roomId,
      p_expected_revision: body.expectedRevision,
      p_floor: b?.floor ?? null,
      p_x: b?.x ?? null,
      p_y: b?.y ?? null,
      p_w: b?.w ?? null,
      p_h: b?.h ?? null,
    });
    if (error) {
      if (error.code === "42501") return jsonError("Only housing officers can move rooms.", 403);
      if (error.code === "23P01" || error.code === "23514") {
        return NextResponse.json({ status: "failed", error: error.message }, { status: 409 });
      }
      return jsonError("Couldn't move the room. Try again.", 500);
    }
    const result = data as { status: "saved" | "conflict"; revision: number };
    const after = await snapshot(supabase, orgId);
    if (!after) return jsonError("The room moved, but the house didn't reload. Refresh the page.", 500);
    return NextResponse.json({ status: result.status, ...after }, { status: result.status === "conflict" ? 409 : 200 });
  },
);
