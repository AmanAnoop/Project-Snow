import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { managesTravel } from "@/lib/travel-access";
import { assignRiderProblem, autoAssign, MAX_SEATS, type SeatDriver, type SeatRider } from "@/lib/trip-seating";
import { logActivity } from "@/lib/activity";

/**
 * Drivers and riders for a trip. Organizers only. The database (migration 088)
 * also refuses a full car, a driver riding, and members of another chapter.
 */
const body = z.discriminatedUnion("action", [
  z.object({
    orgId: uuid, action: z.literal("add_driver"), memberId: uuid,
    seats: z.number().int().min(0).max(MAX_SEATS), vehicle: z.string().max(120).optional(),
  }),
  z.object({
    orgId: uuid, action: z.literal("update_driver"), driverId: uuid,
    seats: z.number().int().min(0).max(MAX_SEATS), vehicle: z.string().max(120).optional(),
  }),
  z.object({ orgId: uuid, action: z.literal("remove_driver"), driverId: uuid }),
  z.object({ orgId: uuid, action: z.literal("assign_rider"), memberId: uuid, driverId: uuid.nullable() }),
  z.object({ orgId: uuid, action: z.literal("auto_assign") }),
]);

function tripIdFromUrl(request: Request): string | null {
  const parts = new URL(request.url).pathname.split("/");
  const i = parts.indexOf("travel");
  const id = i >= 0 ? parts[i + 1] : null;
  return id && uuid.safeParse(id).success ? id : null;
}

export const POST = orgRoute({ body }, async ({ request, supabase, user, orgId, body: input }) => {
  if (!(await managesTravel(supabase, orgId))) return jsonError("Only trip organizers can arrange cars", 403);
  const tripId = tripIdFromUrl(request);
  if (!tripId) return jsonError("Trip not found", 404);

  const { data: trip } = await supabase
    .from("greek_travel_trips").select("id").eq("id", tripId).eq("org_id", orgId).maybeSingle();
  if (!trip) return jsonError("Trip not found", 404);

  const [driversRes, ridersRes, rsvpsRes, membersRes] = await Promise.all([
    supabase.from("greek_trip_drivers").select("id, member_id, seats").eq("trip_id", tripId),
    supabase.from("greek_trip_riders").select("id, member_id, driver_id").eq("trip_id", tripId),
    supabase.from("greek_trip_rsvps").select("member_id, status").eq("trip_id", tripId),
    supabase.from("member_profiles").select("id, full_name").eq("org_id", orgId),
  ]);
  if (driversRes.error) return jsonError("Seating isn't set up yet (migration 088 not applied)", 503);
  const names = new Map((membersRes.data ?? []).map((m) => [String(m.id), String(m.full_name)]));
  const drivers: SeatDriver[] = (driversRes.data ?? []).map((d) => ({
    id: String(d.id), memberId: String(d.member_id), seats: Number(d.seats),
    name: `${names.get(String(d.member_id)) ?? "This driver"}'s car`,
  }));
  const riders: SeatRider[] = (ridersRes.data ?? []).map((r) => ({ memberId: String(r.member_id), driverId: String(r.driver_id) }));
  const attending = (rsvpsRes.data ?? []).filter((r) => r.status === "attending").map((r) => String(r.member_id));

  const fail = (msg: string | undefined) => jsonError(msg ?? "Couldn't save", 409);

  switch (input.action) {
    case "add_driver": {
      if (!names.has(input.memberId)) return jsonError("Member not found", 404);
      // A rider who becomes a driver leaves the car they were in.
      await supabase.from("greek_trip_riders").delete().eq("trip_id", tripId).eq("member_id", input.memberId);
      const { error } = await supabase.from("greek_trip_drivers").insert({
        org_id: orgId, trip_id: tripId, member_id: input.memberId, seats: input.seats,
        vehicle: input.vehicle?.trim() || null, created_by: user.id,
      });
      if (error) return fail(error.code === "23505" ? "This member is already driving" : error.message);
      await logActivity(supabase, {
        orgId, actorId: user.id, entityType: "trip", entityId: tripId, action: "driver_added",
        summary: `added ${names.get(input.memberId)} as a driver (${input.seats} seats)`,
      });
      break;
    }
    case "update_driver": {
      const d = drivers.find((x) => x.id === input.driverId);
      if (!d) return jsonError("Driver not found", 404);
      const inCar = riders.filter((r) => r.driverId === d.id).length;
      if (input.seats < inCar) return fail(`${inCar} people already ride in this car. Move someone first.`);
      const { error } = await supabase.from("greek_trip_drivers")
        .update({ seats: input.seats, vehicle: input.vehicle?.trim() || null })
        .eq("id", d.id).eq("trip_id", tripId);
      if (error) return fail(error.message);
      break;
    }
    case "remove_driver": {
      // Riders in this car go back to "unassigned" (cascade).
      const { error } = await supabase.from("greek_trip_drivers").delete().eq("id", input.driverId).eq("trip_id", tripId);
      if (error) return fail(error.message);
      break;
    }
    case "assign_rider": {
      if (!names.has(input.memberId)) return jsonError("Member not found", 404);
      if (input.driverId === null) {
        const { error } = await supabase.from("greek_trip_riders").delete().eq("trip_id", tripId).eq("member_id", input.memberId);
        if (error) return fail(error.message);
        break;
      }
      const problem = assignRiderProblem({ drivers, riders, memberId: input.memberId, driverId: input.driverId });
      if (problem) return fail(problem);
      const { error } = await supabase.from("greek_trip_riders").upsert(
        { org_id: orgId, trip_id: tripId, driver_id: input.driverId, member_id: input.memberId },
        { onConflict: "trip_id,member_id" },
      );
      if (error) return fail(error.message);
      break;
    }
    case "auto_assign": {
      const plan = autoAssign({ drivers, riders, attending });
      if (plan.length === 0) return NextResponse.json({ assigned: 0, message: "No open seats or nobody left to seat." });
      const { error } = await supabase.from("greek_trip_riders").upsert(
        plan.map((p) => ({ org_id: orgId, trip_id: tripId, driver_id: p.driverId, member_id: p.memberId })),
        { onConflict: "trip_id,member_id" },
      );
      if (error) return fail(error.message);
      return NextResponse.json({ assigned: plan.length, message: `Seated ${plan.length} ${plan.length === 1 ? "person" : "people"}.` });
    }
  }

  return NextResponse.json({ ok: true });
});
