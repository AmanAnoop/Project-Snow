import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, publicRoute } from "@/lib/api/org-route";
import { matchIfDue } from "@/lib/rides/dispatch";
import { rideToken } from "@/lib/rides/open";
import { riderView, type CarPlace, type RideStatusRow } from "@/lib/rides/rider-view";
import { readRideSettings } from "@/lib/rides/settings";
import { hashRideSecret } from "@/lib/rides/tokens";
import { createServiceClient } from "@/lib/supabase/server";

/** One rider's own ride. The limit leaves room for a party on one network, each phone asking every ten seconds. */
export const POST = publicRoute(
  { name: "ride-status", limit: { limit: 1500, windowMs: 60_000 }, body: z.object({ ride: rideToken }) },
  async ({ body }) => {
    const service = await createServiceClient();
    const read = async () => {
      const { data, error } = await service.rpc("ride_status", { p_token_hash: hashRideSecret(body.ride) });
      if (error) throw error;
      return data as RideStatusRow | null;
    };
    let data = await read();
    if (data?.status === "waiting") {
      await matchIfDue(service, data.event_id);
      data = await read();
    }
    if (!data) return jsonError("We couldn't find that ride.", 404);
    // Without the car's place the rest still answers.
    const coming = ["assigned", "arrived"].includes(data.status);
    const place = coming ? (await service.rpc("ride_car_place", { p_ride_hash: hashRideSecret(body.ride) })).data as CarPlace | null : null;
    const settings = readRideSettings((await service.rpc("ride_event_settings", { p_event_id: data.event_id })).data);
    const lastCall = (await service.rpc("ride_last_call_now", { p_event_id: data.event_id })).data;
    return NextResponse.json(riderView({ ...data, last_call: typeof lastCall === "boolean" ? lastCall : data.last_call }, undefined, settings, place), { headers: { "Cache-Control": "no-store" } });
  },
);
