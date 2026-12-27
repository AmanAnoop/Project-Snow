import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute } from "@/lib/api/org-route";
import { normalizePhone } from "@/lib/phone";
import { driverAction, driverActions, driverSignUp } from "@/lib/rides/driver";
import { eventRoute } from "@/lib/rides/officer";
import { createServiceClient } from "@/lib/supabase/server";

/** A member's own driving for one event. The database looks up whose it is, so there is no driver to name here. */
export const POST = orgRoute(
  { params: eventRoute.params, feature: eventRoute.feature, resolveOrgId: eventRoute.resolveOrgId, body: z.union([driverSignUp, ...driverActions]) },
  async ({ supabase, params: { eventId }, body }) => {
    const key = { eventId, tokenHash: null };
    const service = await createServiceClient();
    if (body.action === "sign_up") {
      const phone = normalizePhone(body.phone);
      if (!phone) return jsonError("Enter a phone number with its area code.", 400);
      const { error } = await supabase.rpc("ride_driver_sign_up", { p_event_id: eventId, p_first_name: body.firstName, p_phone: phone, p_car: body.car, p_seats: body.seats, p_confirmed: body.confirmed });
      if (error) throw error;
      return NextResponse.json({ drive: await driverAction(supabase, service, key, { action: "view" }) });
    }
    return NextResponse.json({ drive: await driverAction(supabase, service, key, body) }, { headers: { "Cache-Control": "no-store" } });
  },
);
