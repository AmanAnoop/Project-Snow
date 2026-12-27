import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { uuid } from "@/lib/api/org-route";

/** What every party door route for one event needs. Whose chapter it is comes from the event. */
export const partyEvent = {
  params: z.object({ eventId: uuid }),
  feature: "party_door" as const,
  resolveOrgId: async ({ supabase, params }: { supabase: SupabaseClient; params: { eventId: string } }) =>
    (await supabase.from("events").select("org_id").eq("id", params.eventId).maybeSingle()).data?.org_id as string | undefined,
};
