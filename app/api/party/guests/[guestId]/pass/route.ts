import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { hashPass, passToken, passUrl } from "@/lib/party/pass";
import { createServiceClient } from "@/lib/supabase/server";

/** The link to one guest's pass, for their host or whoever keeps the guest list. The database decides who that is: nobody else can read the guest. */
export const POST = orgRoute(
  {
    params: z.object({ guestId: uuid }),
    feature: "party_door",
    resolveOrgId: async ({ supabase, params }) => {
      const { data } = await supabase.from("event_guests").select("event_id").eq("id", params.guestId).maybeSingle();
      if (!data) return undefined;
      return (await supabase.from("events").select("org_id").eq("id", data.event_id).maybeSingle()).data?.org_id as string | undefined;
    },
  },
  async ({ supabase, params }) => {
    const { data: guest, error } = await supabase.from("event_guests").select("id, status").eq("id", params.guestId).maybeSingle();
    if (error) throw error;
    if (!guest || guest.status === "removed") return jsonError("This guest isn't on the list any more.", 404);
    const saved = await (await createServiceClient()).rpc("guest_pass_set", { p_guest_id: params.guestId, p_pass_hash: hashPass(passToken(params.guestId)) });
    if (saved.error) throw saved.error;
    if (saved.data !== true) return jsonError("The pass couldn't be made. Reload the page and try again.", 409);
    return NextResponse.json({ url: passUrl(params.guestId) }, { headers: { "Cache-Control": "no-store" } });
  },
);
