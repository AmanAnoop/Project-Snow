import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { uploadPrivateFile } from "@/lib/supabase/private-files";
import { eventCoverAddress } from "@/lib/event-cover";

const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);

/**
 * Uploads an event cover to the private photos bucket. Returns the address to
 * save on the event (it opens through /api/events/cover), not a storage link,
 * because a public link to a private bucket never opens.
 */
export const POST = orgRoute(
  {
    form: z.object({ org_id: uuid, file: z.instanceof(Blob) }),
    resolveOrgId: async ({ form }) => form.org_id,
  },
  async ({ supabase, orgId, form }) => {
    const file = form.file;
    const mime = file.type || "image/jpeg";
    if (!ALLOWED.has(mime)) return jsonError("Use a JPEG, PNG or WebP image.", 400);
    if (file.size > MAX_BYTES) return jsonError("The image must be under 8 MB.", 400);

    const name = file instanceof File ? file.name : "cover.jpg";
    const path = `event-covers/${orgId}/${Date.now()}-${name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80)}`;
    const uploaded = await uploadPrivateFile(supabase, {
      bucket: "photos",
      path,
      file: await file.arrayBuffer(),
      owner: { orgId },
      contentType: mime,
    });
    if (!uploaded.ok) return jsonError(uploaded.error, uploaded.status);

    return NextResponse.json({ storagePath: uploaded.path, url: eventCoverAddress(uploaded.path) });
  },
);
