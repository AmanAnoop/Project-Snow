import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, publicRoute } from "@/lib/api/org-route";
import { rideToken } from "@/lib/rides/open";
import { hashRideSecret } from "@/lib/rides/tokens";
import { createServiceClient } from "@/lib/supabase/server";

/** A group contact's totals. There is nobody's name, address, phone or car to give here. */
export const POST = publicRoute({ name: "ride-group", limit: { limit: 300, windowMs: 60_000 }, body: z.object({ token: rideToken }) }, async ({ body }) => {
  const { data, error } = await (await createServiceClient()).rpc("ride_group_totals", { p_link_hash: hashRideSecret(body.token) });
  if (error) throw error;
  if (!data) return jsonError("This link isn't open. Ask the officer for a new one.", 404);
  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
});
