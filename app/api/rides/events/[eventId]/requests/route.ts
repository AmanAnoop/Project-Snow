import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { dispatchRides } from "@/lib/rides/dispatch";
import { eventRoute } from "@/lib/rides/officer";
import { createServiceClient } from "@/lib/supabase/server";

const body = z.union([
  z.object({ action: z.literal("front"), requestId: uuid, reason: z.string().trim().min(1, "Say why they go first.").max(200) }),
  z.object({ action: z.enum(["cancel", "home"]), requestId: uuid }),
]);

/** An officer moves someone to the front with a reason, takes them off the line, or says they got home. */
export const POST = orgRoute({ ...eventRoute, body }, async ({ supabase, params: { eventId }, body: ask }) => {
  const { error } = ask.action === "front"
    ? await supabase.rpc("ride_move_to_front", { p_request_id: ask.requestId, p_reason: ask.reason })
    : await supabase.rpc(ask.action === "home" ? "ride_mark_home" : "ride_end_request", { p_request_id: ask.requestId });
  if (error) throw error;
  await dispatchRides(await createServiceClient(), eventId);
  return NextResponse.json({ saved: true });
});
