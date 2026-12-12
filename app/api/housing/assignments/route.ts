import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { todayInZone } from "@/lib/datetime";
import { staysOverlap, validateMoveDates } from "@/lib/housing-charges";
import { canManageHousing } from "@/lib/housing-access";
import type { SupabaseClient } from "@supabase/supabase-js";

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const SELECT = "*, member_profiles(full_name, user_id)";

type Stay = { id: string; room_id: string; member_id: string; move_in: string | null; move_out: string | null };

async function stayConflict(
  supabase: SupabaseClient,
  orgId: string,
  stay: { id?: string; roomId: string; memberId: string; moveIn: string | null; moveOut: string | null },
): Promise<string | null> {
  const { data: room } = await supabase
    .from("housing_rooms")
    .select("id, org_id, capacity, room_number")
    .eq("id", stay.roomId)
    .maybeSingle();
  if (!room || String(room.org_id) !== orgId) return "Room not found";

  const { data: rows } = await supabase
    .from("housing_assignments")
    .select("id, room_id, member_id, move_in, move_out, housing_rooms!inner(org_id)")
    .eq("housing_rooms.org_id", orgId)
    .or(`room_id.eq.${stay.roomId},member_id.eq.${stay.memberId}`);
  const others = ((rows ?? []) as Stay[]).filter((r) => r.id !== stay.id);
  const mine = { move_in: stay.moveIn, move_out: stay.moveOut };

  if (others.some((r) => r.member_id === stay.memberId && staysOverlap(r, mine))) {
    return "This member already has a room for those dates. Set a move-out date on the other room first.";
  }
  const sameRoom = others.filter((r) => r.room_id === stay.roomId && staysOverlap(r, mine));
  if (sameRoom.length >= Number(room.capacity ?? 1)) {
    return `Room ${room.room_number} is full for those dates (capacity ${room.capacity ?? 1}).`;
  }
  return null;
}

export const POST = orgRoute(
  {
    body: z.object({
      orgId: uuid,
      roomId: uuid,
      memberId: uuid,
      moveIn: dateKey.nullish(),
      moveOut: dateKey.nullish(),
      rentAmount: z.number().min(0).max(100000).nullish(),
      rentPeriod: z.enum(["monthly", "semester"]).optional(),
      depositPaid: z.boolean().optional(),
    }),
  },
  async ({ supabase, orgId, role, body }) => {
    if (!canManageHousing(role)) return jsonError("Forbidden", 403);
    const moveIn = body.moveIn ?? todayInZone(await loadOrgTimeZone(supabase, orgId));
    const moveOut = body.moveOut ?? null;
    const invalid = validateMoveDates(moveIn, moveOut);
    if (invalid) return jsonError(invalid, 400);

    const conflict = await stayConflict(supabase, orgId, { roomId: body.roomId, memberId: body.memberId, moveIn, moveOut });
    if (conflict) return jsonError(conflict, conflict === "Room not found" ? 404 : 409);

    const { data, error } = await supabase
      .from("housing_assignments")
      .insert({
        room_id: body.roomId,
        member_id: body.memberId,
        move_in: moveIn,
        move_out: moveOut,
        rent_amount: body.rentAmount ?? null,
        rent_period: body.rentPeriod ?? "monthly",
        deposit_paid: body.depositPaid ?? false,
      })
      .select(SELECT)
      .single();
    if (error) return jsonError(error.code === "23514" ? error.message : "Couldn't assign the room", error.code === "23514" ? 400 : 500);
    return NextResponse.json(data, { status: 201 });
  },
);

export const PATCH = orgRoute(
  {
    body: z.object({
      orgId: uuid,
      id: uuid,
      rentDueDay: z.union([z.number().int().min(1).max(28), z.null(), z.literal("")]).optional(),
      moveIn: dateKey.nullish(),
      moveOut: dateKey.nullish(),
      rentAmount: z.number().min(0).max(100000).nullish(),
      rentPeriod: z.enum(["monthly", "semester"]).optional(),
      depositPaid: z.boolean().optional(),
    }),
  },
  async ({ supabase, orgId, role, body }) => {
    if (!canManageHousing(role)) return jsonError("Forbidden", 403);
    const { data: current } = await supabase
      .from("housing_assignments")
      .select("id, room_id, member_id, move_in, move_out, housing_rooms!inner(org_id)")
      .eq("id", body.id)
      .eq("housing_rooms.org_id", orgId)
      .maybeSingle();
    if (!current) return jsonError("Assignment not found", 404);

    const updates: Record<string, unknown> = {};
    if (body.rentDueDay !== undefined) updates.rent_due_day = body.rentDueDay === "" ? null : body.rentDueDay;
    if (body.rentAmount !== undefined) updates.rent_amount = body.rentAmount;
    if (body.rentPeriod !== undefined) updates.rent_period = body.rentPeriod;
    if (body.depositPaid !== undefined) updates.deposit_paid = body.depositPaid;
    if (body.moveIn !== undefined) updates.move_in = body.moveIn;
    if (body.moveOut !== undefined) updates.move_out = body.moveOut;
    if (Object.keys(updates).length === 0) return jsonError("Nothing to update", 400);

    if (body.moveIn !== undefined || body.moveOut !== undefined) {
      const moveIn = body.moveIn !== undefined ? body.moveIn ?? null : current.move_in;
      const moveOut = body.moveOut !== undefined ? body.moveOut ?? null : current.move_out;
      const invalid = validateMoveDates(moveIn, moveOut);
      if (invalid) return jsonError(invalid, 400);
      const conflict = await stayConflict(supabase, orgId, {
        id: current.id, roomId: current.room_id, memberId: current.member_id, moveIn, moveOut,
      });
      if (conflict) return jsonError(conflict, 409);
    }

    const { data, error } = await supabase
      .from("housing_assignments")
      .update(updates)
      .eq("id", body.id)
      .select(SELECT)
      .single();
    if (error) return jsonError("Couldn't update the assignment", 500);
    return NextResponse.json(data);
  },
);

/** Move out: sets the move-out date (today in the chapter's time zone unless given). */
export const DELETE = orgRoute(
  { query: z.object({ org_id: uuid, id: uuid, move_out: dateKey.optional() }) },
  async ({ supabase, orgId, role, query }) => {
    if (!canManageHousing(role)) return jsonError("Forbidden", 403);
    const { data: current } = await supabase
      .from("housing_assignments")
      .select("id, move_in, housing_rooms!inner(org_id)")
      .eq("id", query.id)
      .eq("housing_rooms.org_id", orgId)
      .maybeSingle();
    if (!current) return jsonError("Assignment not found", 404);
    const moveOut = query.move_out ?? todayInZone(await loadOrgTimeZone(supabase, orgId));
    const invalid = validateMoveDates(current.move_in, moveOut);
    if (invalid) return jsonError(invalid, 400);

    const { error } = await supabase.from("housing_assignments").update({ move_out: moveOut }).eq("id", query.id);
    if (error) return jsonError("Couldn't record the move-out", 500);
    return NextResponse.json({ success: true, move_out: moveOut });
  },
);
