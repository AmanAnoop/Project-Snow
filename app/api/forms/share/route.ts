import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, publicRoute } from "@/lib/api/org-route";
import { isPublicFormClosed } from "@/lib/form-public";
import { createServiceClient } from "@/lib/supabase/server";

/** Public form metadata by share token (no auth). */
export const GET = publicRoute(
  { name: "form-view", limit: { limit: 30, windowMs: 60_000 }, query: z.object({ token: z.string().min(8).max(200) }) },
  async ({ query }) => {
    // A logged-out visitor has no database access; the share token is the
    // credential, and only the fields needed to render the form are returned.
    const supabase = await createServiceClient();
    const { data, error } = await supabase
      .from("forms")
      .select("id, org_id, title, description, type, fields, is_required, due_date, revision, organizations(timezone)")
      .eq("share_token", query.token)
      .maybeSingle();
    if (error) throw error;
    if (!data) return jsonError("Form not found", 404);

    const { organizations, ...form } = data;
    const org = organizations as { timezone?: string | null } | { timezone?: string | null }[] | null;
    if (isPublicFormClosed(form.due_date, (Array.isArray(org) ? org[0] : org)?.timezone)) {
      return jsonError("This form is closed and no longer takes answers.", 410, { title: form.title });
    }
    return NextResponse.json({ form });
  },
);
