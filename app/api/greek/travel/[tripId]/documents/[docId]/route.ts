import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { createPrivateFileLink } from "@/lib/supabase/private-files";

/**
 * Opens a trip document. Anyone in the chapter who can see the trip can open
 * its documents (the same as before); the link lasts ten minutes.
 */
export const GET = orgRoute(
  {
    params: z.object({ tripId: uuid, docId: uuid }),
    resolveOrgId: async ({ supabase, params }) =>
      (await supabase.from("greek_travel_trips").select("org_id").eq("id", params.tripId).maybeSingle()).data?.org_id,
  },
  async ({ supabase, orgId, params }) => {
    // Read through the person's own session, so the trip's row rules decide.
    const { data: doc, error } = await supabase
      .from("greek_trip_documents")
      .select("id, url")
      .eq("id", params.docId)
      .eq("trip_id", params.tripId)
      .maybeSingle();
    if (error) throw error;
    if (!doc) return jsonError("We couldn't find that document.", 404);

    const link = await createPrivateFileLink(supabase, {
      bucket: "documents",
      stored: doc.url,
      owner: { orgId },
      canView: true,
    });
    if (!link.ok) return jsonError(link.error, link.status);
    const response = NextResponse.redirect(link.url, 302);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  },
);
