import { NextResponse } from "next/server";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { POSITION_ADMIN_ROLES } from "@/lib/positions";

async function changeHolder(
  supabase: SupabaseClient,
  orgId: string,
  positionId: string | null,
  memberId: string | null,
  holderId: string | null,
  replace: boolean,
) {
  const { error } = await supabase.rpc("change_org_position_holder", {
    p_org_id: orgId,
    p_position_id: positionId,
    p_member_id: memberId,
    p_holder_id: holderId,
    p_replace: replace,
  });
  if (error?.code === "42501") return jsonError(error.message, 403);
  if (error?.code === "22023") return jsonError(error.message, 400);
  if (error?.code === "P0002") return jsonError("We couldn't find that position or term.", 404);
  if (error?.code === "23505") return jsonError("That member already has a term in this position.", 409);
  if (error) throw error;
  return NextResponse.json({ ok: true }, { status: holderId ? 200 : 201 });
}

export const POST = orgRoute(
  {
    body: z.object({ orgId: uuid, positionId: uuid, memberId: uuid, replace: z.boolean().optional() }),
    roles: POSITION_ADMIN_ROLES,
  },
  async ({ supabase, orgId, body }) => changeHolder(
    supabase, orgId, body.positionId, body.memberId, null, body.replace ?? true,
  ),
);

export const DELETE = orgRoute(
  { body: z.object({ orgId: uuid, holderId: uuid }), roles: POSITION_ADMIN_ROLES },
  async ({ supabase, orgId, body }) => changeHolder(supabase, orgId, null, null, body.holderId, false),
);
