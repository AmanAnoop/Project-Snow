import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { requireAnyPermission } from "@/lib/api-org-role";
import { REPAIR_PERMISSIONS } from "@/lib/housing-access";
import { isSafePhotoUrl } from "@/lib/housing-charges";
import { createPrivateFileLink, uploadPrivateFile } from "@/lib/supabase/private-files";

/**
 * Repair photos (#263). A member uploads a photo with their request; it goes
 * to the private photos bucket under the chapter's maintenance folder, and
 * maintenance_photos keeps its path, never a link. Opening it makes a link that
 * lasts ten minutes, only for the person who filed the request and the
 * officers who handle repairs.
 */

const MAX_BYTES = 10 * 1024 * 1024;
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export const POST = orgRoute(
  {
    form: z.object({ org_id: uuid, file: z.instanceof(Blob) }),
    resolveOrgId: async ({ form }) => form.org_id,
  },
  async ({ supabase, orgId, form }) => {
    const file = form.file;
    const ext = EXT[file.type];
    if (!ext) return jsonError("Use a JPEG, PNG or WebP photo.", 400);
    if (file.size === 0) return jsonError("That photo is empty. Take or pick it again.", 400);
    if (file.size > MAX_BYTES) return jsonError("The photo must be under 10 MB.", 400);
    const uploaded = await uploadPrivateFile(supabase, {
      bucket: "photos",
      path: `${orgId}/maintenance/${crypto.randomUUID()}.${ext}`,
      file: await file.arrayBuffer(),
      owner: { orgId },
      contentType: file.type,
    });
    if (!uploaded.ok) return jsonError(uploaded.error, uploaded.status);
    return NextResponse.json({ photoPath: uploaded.path }, { status: 201 });
  },
);

export const GET = orgRoute(
  { query: z.object({ org_id: uuid, id: uuid }) },
  async ({ supabase, user, orgId, query }) => {
    // The database shows members only their own requests, and officers all of them. Storage follows the same rule (migration 287).
    const { data: row } = await supabase
      .from("maintenance_requests")
      .select("id, org_id, submitted_by, photo_url")
      .eq("id", query.id)
      .eq("org_id", orgId)
      .maybeSingle();
    if (!row) return jsonError("Request not found", 404);
    const denied = row.submitted_by === user.id ? null : await requireAnyPermission(supabase, orgId, REPAIR_PERMISSIONS);
    if (denied?.status === 503) return denied;
    if (denied) return jsonError("You don't have permission to open this photo.", 403);

    // An uploaded photo (migration 287), shown only to those who can see the request.
    const { data: photo } = await supabase
      .from("maintenance_photos")
      .select("path")
      .eq("request_id", row.id)
      .maybeSingle();
    if (!photo?.path) {
      // An older request with a pasted link.
      if (row.photo_url && isSafePhotoUrl(row.photo_url)) return NextResponse.json({ url: row.photo_url });
      return jsonError("This request has no photo.", 404);
    }
    const link = await createPrivateFileLink(supabase, {
      bucket: "photos",
      stored: String(photo.path),
      owner: { orgId: String(row.org_id) },
      canView: true,
    });
    if (!link.ok) return jsonError(link.error, link.status);
    return NextResponse.json({ url: link.url });
  },
);
