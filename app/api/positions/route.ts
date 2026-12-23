import { NextResponse } from "next/server";
import { z } from "zod";
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { PERMISSION_KEYS } from "@/lib/permissions";
import { loadPositions } from "@/lib/positions-db";
import { POSITION_EDITOR_ROLES, uniquePositionKey } from "@/lib/positions";

export const GET = orgRoute(
  { query: z.object({ org_id: uuid }) },
  async ({ supabase, orgId }) => NextResponse.json({ positions: await loadPositions(supabase, orgId) }),
);

const title = z.string().trim().min(2, "Give the position a name").max(80);
const description = z.string().trim().max(300).nullable().optional();
const permissions = z.array(z.enum(PERMISSION_KEYS)).max(PERMISSION_KEYS.length).optional();

function saveError(error: PostgrestError) {
  if (["42501", "22023"].includes(error.code)) return jsonError(error.message, error.code === "42501" ? 403 : 400);
  if (error.code === "P0002") return jsonError("Position not found.", 404);
  if (error.code === "23505") return jsonError("There is already a position with that name.", 409);
  throw error;
}

async function save(
  supabase: SupabaseClient,
  orgId: string,
  positionId: string | null,
  key: string | null,
  body: { title?: string; description?: string | null; permissions?: readonly string[] },
) {
  const { data, error } = await supabase.rpc("save_org_position", {
    p_org_id: orgId,
    p_position_id: positionId,
    p_key: key,
    p_title: body.title ?? null,
    p_description: body.description ?? null,
    p_set_description: body.description !== undefined,
    p_permissions: body.permissions ?? null,
  });
  if (error) return saveError(error);
  return NextResponse.json({ position: data }, { status: positionId ? 200 : 201 });
}

export const POST = orgRoute(
  { body: z.object({ orgId: uuid, title, description, permissions }), roles: POSITION_EDITOR_ROLES },
  async ({ supabase, orgId, body }) => {
    const { data, error } = await supabase.from("org_positions").select("key").eq("org_id", orgId);
    if (error) throw error;
    const key = uniquePositionKey(body.title, (data ?? []).map((p) => String(p.key)));
    return save(supabase, orgId, null, key, body);
  },
);

export const PATCH = orgRoute(
  {
    body: z.object({ orgId: uuid, positionId: uuid, title: title.optional(), description, permissions }),
    roles: POSITION_EDITOR_ROLES,
  },
  async ({ supabase, orgId, body }) => {
    if (body.title === undefined && body.description === undefined && body.permissions === undefined) {
      return jsonError("Nothing to change.", 400);
    }
    return save(supabase, orgId, body.positionId, null, body);
  },
);
