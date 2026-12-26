import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { uploadPrivateFile } from "@/lib/supabase/private-files";
import { managesTravel } from "@/lib/travel-access";

const MAX_BYTES = 15 * 1024 * 1024;
const ALLOWED = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/jpeg", "image/png",
]);

/**
 * Uploads a trip document to the private documents bucket. The row keeps the
 * file's path; it opens through /api/greek/travel/[tripId]/documents/[docId],
 * which makes a short-lived link (a public link to a private bucket never opens).
 */
export const POST = orgRoute(
  {
    params: z.object({ tripId: uuid }),
    form: z.object({ file: z.instanceof(Blob) }).passthrough(),
    resolveOrgId: async ({ supabase, params }) =>
      (await supabase.from("greek_travel_trips").select("org_id").eq("id", params.tripId).maybeSingle()).data?.org_id,
    authorize: async ({ supabase, orgId }) =>
      (await managesTravel(supabase, orgId)) || "Only trip organizers can add documents.",
  },
  async ({ supabase, user, orgId, params, form }) => {
    const file = form.file;
    const mime = file.type || "application/octet-stream";
    if (!ALLOWED.has(mime)) return jsonError("Use a PDF, Word (.docx), PNG or JPG file.", 400);
    if (file.size > MAX_BYTES) return jsonError("The file must be under 15 MB.", 400);

    const name = file instanceof File ? file.name : "document.pdf";
    const safeName = name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100);
    const uploaded = await uploadPrivateFile(supabase, {
      bucket: "documents",
      path: `travel/${orgId}/${params.tripId}/${Date.now()}-${safeName}`,
      file: await file.arrayBuffer(),
      owner: { orgId },
      contentType: mime,
    });
    if (!uploaded.ok) return jsonError(uploaded.error, uploaded.status);

    // uploaded_by points at profiles; leave it empty if this person has no profile row.
    const { data: profile } = await supabase.from("profiles").select("id").eq("id", user.id).maybeSingle();
    const { data: doc, error } = await supabase.from("greek_trip_documents").insert({
      trip_id: params.tripId,
      filename: name,
      url: uploaded.path,
      uploaded_by: profile?.id ?? null,
    }).select().single();
    if (error) throw error;
    return NextResponse.json(doc, { status: 201 });
  },
);
