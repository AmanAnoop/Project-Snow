import { NextResponse } from "next/server";
import { z } from "zod";
import { dbError } from "@/lib/api/errors";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { todayInZone } from "@/lib/datetime";
import { confirmsChange, rentChangeForMove, sameTerms, stayMovedFrom, staysOverlap, validateMoveDates, type RentChange } from "@/lib/housing-charges";
import { canManageHousing } from "@/lib/housing-access";
import type { SupabaseClient } from "@supabase/supabase-js";

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const SELECT = "*, member_profiles(full_name, user_id)";
const terms = z.object({ amount: z.number().nullable(), period: z.enum(["monthly", "semester"]), fromRoom: z.boolean() });
/** The old and new rent an officer saw and agreed to, exactly as `rentChange` gave them. */
const confirmedRent = z.object({ from: terms, to: terms }).nullish();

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

/** What a rent change was worked out from. The save checks it is still so (migration 289). */
interface RentSeen {
  rent_amount: number | null;
  rent_period: "monthly" | "semester";
  room_rent: number | null;
  moved_from: { move_out: string | null; rent_amount: number | null; rent_period: "monthly" | "semester"; room_rent: number | null } | null;
}

/**
 * When a new stay moves the member out of a room they just left, how their rent
 * changes. A move never changes rent unless the request confirms it.
 */
async function rentChangeOnMove(
  supabase: SupabaseClient,
  orgId: string,
  stay: { roomId: string; memberId: string; moveIn: string; rentAmount: number | null; rentPeriod: "monthly" | "semester" },
): Promise<{ change: RentChange | null; seen: RentSeen } | { error: string }> {
  const [{ data: rows, error }, { data: room, error: roomError }] = await Promise.all([
    supabase
      .from("housing_assignments")
      .select("id, move_in, move_out, rent_amount, rent_period, housing_rooms!inner(org_id, monthly_rent)")
      .eq("housing_rooms.org_id", orgId)
      .eq("member_id", stay.memberId)
      .lt("move_out", stay.moveIn)
      .order("id"),
    supabase.from("housing_rooms").select("monthly_rent").eq("id", stay.roomId).maybeSingle(),
  ]);
  if (error || roomError) return { error: "Couldn't check the member's rent. Try again." };
  type Row = { move_in: string | null; move_out: string | null; rent_amount: number | null; rent_period: string | null; housing_rooms: { monthly_rent: number | null } | Array<{ monthly_rent: number | null }> | null };
  const stays = ((rows ?? []) as Row[]).map((r) => {
    const roomRow = Array.isArray(r.housing_rooms) ? r.housing_rooms[0] : r.housing_rooms;
    return {
      moveIn: r.move_in,
      moveOut: r.move_out,
      rentAmount: r.rent_amount != null ? Number(r.rent_amount) : null,
      rentPeriod: (r.rent_period === "semester" ? "semester" : "monthly") as "monthly" | "semester",
      roomRent: roomRow?.monthly_rent != null ? Number(roomRow.monthly_rent) : null,
    };
  });
  const previous = stayMovedFrom(stays, stay.moveIn);
  const roomRent = room?.monthly_rent != null ? Number(room.monthly_rent) : null;
  return {
    change: rentChangeForMove(previous, { rentAmount: stay.rentAmount, rentPeriod: stay.rentPeriod, roomRent }),
    seen: {
      rent_amount: stay.rentAmount,
      rent_period: stay.rentPeriod,
      room_rent: roomRent,
      moved_from: previous && {
        move_out: previous.moveOut, rent_amount: previous.rentAmount, rent_period: previous.rentPeriod, room_rent: previous.roomRent,
      },
    },
  };
}

/** Asks about the rent, with the exact amounts to send back as `confirmedRent`. */
function askAboutRent(change: RentChange) {
  return jsonError(`${change.message} Confirm the new rent or keep the old one.`, 409, {
    rentChange: { from: change.from, to: change.to, message: change.message },
  });
}

/**
 * Saves a stay in one locked step. `check` works out the rent and either asks
 * about it or says what it saw. If a price changed between that and the save,
 * it is worked out again, so nobody is moved onto a rent the officer didn't see.
 */
async function saveStay(
  supabase: SupabaseClient,
  orgId: string,
  stay: Record<string, unknown>,
  check: () => Promise<{ ask: NextResponse } | { seen: RentSeen | null }>,
  success: number,
) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const checked = await check();
    if ("ask" in checked) return checked.ask;
    const { data: id, error } = await supabase.rpc("save_housing_stay", { p_org_id: orgId, p_stay: stay, p_seen: checked.seen });
    if (!error) {
      const { data } = await supabase.from("housing_assignments").select(SELECT).eq("id", id).maybeSingle();
      return NextResponse.json(data ?? { id }, { status: success });
    }
    if (error.code === "PT409" && error.details === "rent_changed") continue;
    if (error.code === "PT409") return jsonError(error.message, 409);
    return dbError(error, { where: "housing.assignments.save", fallback: "Couldn't save the room. Try again." });
  }
  return jsonError("This room's rent is being changed right now. Try again in a moment.", 409);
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
      confirmedRent,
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

    const rentAmount = body.rentAmount ?? null;
    const rentPeriod = body.rentPeriod ?? "monthly";
    return saveStay(supabase, orgId, {
      room_id: body.roomId,
      member_id: body.memberId,
      move_in: moveIn,
      move_out: moveOut,
      rent_amount: rentAmount,
      rent_period: rentPeriod,
      deposit_paid: body.depositPaid ?? false,
    }, async () => {
      const checked = await rentChangeOnMove(supabase, orgId, { roomId: body.roomId, memberId: body.memberId, moveIn, rentAmount, rentPeriod });
      if ("error" in checked) return { ask: jsonError(checked.error, 500) };
      if (checked.change && !confirmsChange(body.confirmedRent, checked.change)) return { ask: askAboutRent(checked.change) };
      return { seen: checked.seen };
    }, 201);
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
      confirmedRent,
    }),
  },
  async ({ supabase, orgId, role, body }) => {
    if (!canManageHousing(role)) return jsonError("Forbidden", 403);
    const { data: current } = await supabase
      .from("housing_assignments")
      .select("id, room_id, member_id, move_in, move_out, rent_amount, rent_period, housing_rooms!inner(org_id)")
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

    if (body.moveIn !== undefined || body.moveOut !== undefined) {
      const newMoveIn = body.moveIn && body.moveIn !== current.move_in ? body.moveIn : null;
      return saveStay(supabase, orgId, { id: body.id, ...updates }, async () => {
        // A new move-in date can turn this stay into a move from a room the member
        // just left. Ask, as for a new stay, unless it was already that move.
        if (!newMoveIn) return { seen: null };
        const { data: now, error: nowError } = await supabase
          .from("housing_assignments").select("rent_amount, rent_period").eq("id", body.id).maybeSingle();
        if (nowError || !now) return { ask: jsonError("Couldn't check the member's rent. Try again.", 500) };
        // What it charges now, before this change: agreeing to a move once isn't agreeing to a new rent.
        const rentNow = {
          rentAmount: now.rent_amount != null ? Number(now.rent_amount) : null,
          rentPeriod: (now.rent_period === "semester" ? "semester" : "monthly") as "monthly" | "semester",
        };
        const stayRent = {
          roomId: String(current.room_id),
          memberId: String(current.member_id),
          rentAmount: body.rentAmount !== undefined ? body.rentAmount ?? null : (now.rent_amount != null ? Number(now.rent_amount) : null),
          rentPeriod: (body.rentPeriod ?? (now.rent_period === "semester" ? "semester" : "monthly")) as "monthly" | "semester",
        };
        const after = await rentChangeOnMove(supabase, orgId, { ...stayRent, moveIn: newMoveIn });
        if ("error" in after) return { ask: jsonError(after.error, 500) };
        if (!after.change || confirmsChange(body.confirmedRent, after.change)) return { seen: after.seen };
        const before = current.move_in
          ? await rentChangeOnMove(supabase, orgId, { ...stayRent, ...rentNow, moveIn: String(current.move_in) })
          : { change: null };
        if ("error" in before) return { ask: jsonError(before.error, 500) };
        const alreadyThatMove = before.change && sameTerms(before.change.from, after.change.from) && sameTerms(before.change.to, after.change.to);
        return alreadyThatMove ? { seen: after.seen } : { ask: askAboutRent(after.change) };
      }, 200);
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
