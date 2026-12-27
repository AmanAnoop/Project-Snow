import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, publicRoute } from "@/lib/api/org-route";
import { normalizePhone } from "@/lib/phone";
import { driverAction, driverActions, driverSignUp } from "@/lib/rides/driver";
import { rideToken } from "@/lib/rides/open";
import { hashRideSecret } from "@/lib/rides/tokens";
import { createServiceClient } from "@/lib/supabase/server";

const who = z.object({ driver: rideToken, link: rideToken });

/** An outside driver, known only by the secret their own phone made. The link lets them offer. An officer says yes. */
export const POST = publicRoute(
  { name: "ride-drive", limit: { limit: 600, windowMs: 60_000 }, body: who.and(z.union([driverSignUp, ...driverActions])) },
  async ({ body }) => {
    const service = await createServiceClient();
    const key = { eventId: null, tokenHash: hashRideSecret(body.driver) };
    if (body.action === "sign_up") {
      const phone = normalizePhone(body.phone);
      if (!phone) return jsonError("Enter a phone number with its area code.", 400);
      const { error } = await service.rpc("ride_driver_join", {
        p_link_hash: hashRideSecret(body.link), p_token_hash: key.tokenHash, p_first_name: body.firstName, p_phone: phone, p_car: body.car, p_seats: body.seats, p_confirmed: body.confirmed,
      });
      if (error) throw error;
      return NextResponse.json({ drive: await driverAction(service, service, key, { action: "view" }) });
    }
    return NextResponse.json({ drive: await driverAction(service, service, key, body) }, { headers: { "Cache-Control": "no-store" } });
  },
);
