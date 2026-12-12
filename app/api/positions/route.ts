import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { loadPositions } from "@/lib/positions-db";
import { POSITION_ADMIN_ROLES, uniquePositionKey } from "@/lib/positions";

/** Positions with their current holders. Any member can read. */
export const GET = orgRoute(
  { query: z.object({ org_id: uuid }) },
  async ({ supabase, orgId }) => NextResponse.json({ positions: await loadPositions(supabase, orgId) }),
);

const title = z.string().trim().min(2, "Give the position a name").max(80);
const description = z.string().trim().max(300).nullable().optional();

/** Add a position (e.g. "House Manager"). */
export const POST = orgRoute(
  { body: z.object({ orgId: uuid, title, description }), roles: POSITION_ADMIN_ROLES },
  async ({ supabase, orgId, body }) => {
    const { data: existing } = await supabase.from("org_positions").select("key, title").eq("org_id", orgId);
    if ((existing ?? []).some((p) => String(p.title).toLowerCase() === body.title.toLowerCase())) {
      return jsonError(`There is already a position called "${body.title}"`, 409);
    }
    const key = uniquePositionKey(body.title, (existing ?? []).map((p) => String(p.key)));
    const { data, error } = await supabase
      .from("org_positions")
      .insert({ org_id: orgId, key, title: body.title, description: body.description ?? null, sort_order: 20 })
      .select("id, key, title")
      .single();
    if (error) return jsonError("Couldn't add the position", 500);
    return NextResponse.json({ position: data }, { status: 201 });
  },
);

/** Rename a position or change its description. The key never changes, so tasks keep pointing at it. */
export const PATCH = orgRoute(
  {
    body: z.object({ orgId: uuid, positionId: uuid, title: title.optional(), description }),
    roles: POSITION_ADMIN_ROLES,
  },
  async ({ supabase, orgId, body }) => {
    const updates: Record<string, unknown> = {};
    if (body.title !== undefined) updates.title = body.title;
    if (body.description !== undefined) updates.description = body.description;
    if (Object.keys(updates).length === 0) return jsonError("Nothing to change", 400);
    const { data, error } = await supabase
      .from("org_positions")
      .update(updates)
      .eq("id", body.positionId)
      .eq("org_id", orgId)
      .select("id, key, title")
      .maybeSingle();
    if (error) return jsonError("Couldn't rename the position", 500);
    if (!data) return jsonError("Position not found", 404);
    return NextResponse.json({ position: data });
  },
);
