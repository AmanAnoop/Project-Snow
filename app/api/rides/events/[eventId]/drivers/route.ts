import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { dispatchRides } from "@/lib/rides/dispatch";
import { eventRoute } from "@/lib/rides/officer";
import { createServiceClient } from "@/lib/supabase/server";

/** An officer approves a driver for tonight, or stops them. The database checks that the driver's own event is one of theirs. */
export const POST = orgRoute(
  { ...eventRoute, body: z.object({ driverId: uuid, action: z.enum(["approve", "end"]) }) },
  async ({ supabase, params: { eventId }, body }) => {
    const { error } = await supabase.rpc("ride_set_driver", { p_driver_id: body.driverId, p_action: body.action });
    if (error) throw error;
    await dispatchRides(await createServiceClient(), eventId);
    return NextResponse.json({ saved: true });
  },
);
