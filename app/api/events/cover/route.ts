import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, jsonError } from "@/lib/api/org-route";
import { createPrivateFileLink } from "@/lib/supabase/private-files";
import { eventCoverOrgId, eventCoverPath } from "@/lib/event-cover";

/**
 * Opens an uploaded event cover. The photos bucket is private, so the saved
 * address points here; members of the chapter get a short-lived link to that
 * one file. Pages anyone can open sign their own cover on the server instead.
 */
export const GET = orgRoute(
  {
    query: z.object({ path: z.string().min(1).max(500) }),
    resolveOrgId: async ({ query }) => {
      const path = eventCoverPath(query.path);
      return path ? eventCoverOrgId(path) : null;
    },
  },
  async ({ supabase, orgId, query }) => {
    const link = await createPrivateFileLink(supabase, {
      bucket: "photos",
      stored: eventCoverPath(query.path),
      owner: { orgId },
      // The cover is shown to the whole chapter; the route already checked membership.
      canView: true,
      expiresInSeconds: 60 * 60,
    });
    if (!link.ok) return jsonError(link.error, link.status);
    const response = NextResponse.redirect(link.url, 302);
    response.headers.set("Cache-Control", "private, max-age=1800");
    return response;
  },
);
