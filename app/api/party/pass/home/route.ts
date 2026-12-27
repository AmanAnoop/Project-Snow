import { NextResponse } from "next/server";
import { z } from "zod";
import { publicRoute } from "@/lib/api/org-route";
import { hashPass } from "@/lib/party/pass";
import { hashRideSecret, tokenForLink } from "@/lib/rides/tokens";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * Get me home, from a pass. It only opens Safe Rides: how the night went, the
 * guest list and the block list are never looked at. When a link can't be made
 * the ride page still opens, where the event's code works.
 */
export const POST = publicRoute(
  { name: "guest-pass-home", limit: { limit: 40, windowMs: 60_000 }, body: z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }) },
  async ({ body }) => {
    const fresh = crypto.randomUUID();
    const { data, error } = await (await createServiceClient()).rpc("guest_pass_ride", {
      p_pass_hash: hashPass(body.token), p_link_id: fresh, p_link_hash: hashRideSecret(tokenForLink(fresh)),
    });
    if (error) console.error("[party] no ride link for a pass", error.code);
    return NextResponse.json({ href: data ? `/ride#${tokenForLink(String(data))}` : "/ride" }, { headers: { "Cache-Control": "no-store" } });
  },
);
