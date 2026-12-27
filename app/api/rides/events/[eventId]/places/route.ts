import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute } from "@/lib/api/org-route";
import { ensurePlatformSecretsLoaded } from "@/lib/platform-secrets";
import { eventRoute } from "@/lib/rides/officer";
import { searchRideAddresses } from "@/lib/rides/places";

/** Addresses for the pickup point, near the officer's phone when it says where it is. */
export const POST = orgRoute(
  { ...eventRoute, body: z.object({ q: z.string().max(200), near: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).nullish() }) },
  async ({ body }) => {
    await ensurePlatformSecretsLoaded();
    const { ok, places } = await searchRideAddresses(body.q, body.near ?? null);
    return NextResponse.json(ok ? { places } : { places, mapDown: true }, { headers: { "Cache-Control": "no-store" } });
  },
);
