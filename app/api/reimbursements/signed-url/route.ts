import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { requireAnyPermission } from "@/lib/finance-permissions";
import { createPrivateFileLink } from "@/lib/supabase/private-files";

/** A short link to one receipt, for finance viewers and the person who asked for the money. */
export const GET = orgRoute(
  { query: z.object({ org_id: uuid, reimbursement_id: uuid }) },
  async ({ supabase, user, orgId, query }) => {
    const { data: request, error } = await supabase.from("reimbursements")
      .select("id, org_id, receipt_url, submitted_by").eq("id", query.reimbursement_id).eq("org_id", orgId).maybeSingle();
    if (error) throw error;
    if (!request) return jsonError("We couldn't find that request.", 404);
    const denied = request.submitted_by === user.id ? null : await requireAnyPermission(supabase, orgId, "view_payments", "manage_budget");
    if (denied?.status === 503) return denied;
    const canView = !denied;
    if (canView && !request.receipt_url) return jsonError("This request has no receipt yet.", 404);

    // Made as the person, so the storage rules are asked too.
    const link = await createPrivateFileLink(supabase, {
      bucket: "receipts", stored: request.receipt_url, owner: { orgId: String(request.org_id) }, canView,
    });
    return link.ok ? NextResponse.json({ url: link.url }) : jsonError(link.error, link.status);
  },
);
