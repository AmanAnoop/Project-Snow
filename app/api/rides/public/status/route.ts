import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, publicRoute } from "@/lib/api/org-route";
import { rideToken } from "@/lib/rides/open";
import { riderView, type RideStatusRow } from "@/lib/rides/rider-view";
import { hashRideSecret } from "@/lib/rides/tokens";
import { createServiceClient } from "@/lib/supabase/server";

/** One rider's own ride. The limit leaves room for a party on one network, each phone asking every ten seconds. */
export const POST = publicRoute(
  { name: "ride-status", limit: { limit: 1500, windowMs: 60_000 }, body: z.object({ ride: rideToken }) },
  async ({ body }) => {
    const service = await createServiceClient();
    const { data, error } = await service.rpc("ride_status", { p_token_hash: hashRideSecret(body.ride) });
    if (error) throw error;
    if (!data) return jsonError("We couldn't find that ride.", 404);
    return NextResponse.json(riderView(data as RideStatusRow), { headers: { "Cache-Control": "no-store" } });
  },
);
