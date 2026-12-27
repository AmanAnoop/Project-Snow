import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, publicRoute } from "@/lib/api/org-route";
import { rideToken } from "@/lib/rides/open";
import { hashRideSecret } from "@/lib/rides/tokens";
import { createServiceClient } from "@/lib/supabase/server";

/** A rider cancels, or gets back in line after missing a car. */
export const POST = publicRoute(
  { name: "ride-act", limit: { limit: 120, windowMs: 60_000 }, body: z.object({ ride: rideToken, action: z.enum(["cancel", "rejoin"]) }) },
  async ({ body }) => {
    const service = await createServiceClient();
    const { data, error } = await service.rpc(body.action === "cancel" ? "ride_cancel" : "ride_rejoin", { p_token_hash: hashRideSecret(body.ride) });
    if (error) throw error;
    if (!data) return jsonError("We couldn't find that ride.", 404);
    return NextResponse.json({ status: data });
  },
);
