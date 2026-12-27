import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { logError } from "@/lib/api/errors";
import { CASE_UNAVAILABLE, caseForOfficer, STANDARDS_ROLES } from "@/lib/standards-access";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * Sanction obligations for a standards case. Officers with standards access
 * only, and never on a case that names them (the database enforces both). A fine becomes a real
 * charge on the member's dues: it carries no case details, just "Standards
 * fine", and the obligation completes when it is paid (database trigger).
 */
export const GET = orgRoute(
  { roles: STANDARDS_ROLES, query: z.object({ org_id: uuid, case_id: uuid }) },
  async ({ supabase, user, orgId, query }) => {
    if (!(await caseForOfficer(supabase, orgId, query.case_id, user.id))) return jsonError(CASE_UNAVAILABLE, 404);
    const { data, error } = await supabase
      .from("sanction_obligations")
      .select("*, payments(id, status, amount, paid_amount)")
      .eq("org_id", orgId)
      .eq("case_id", query.case_id)
      .order("created_at");
    if (error) return jsonError(error.message, 500);
    return NextResponse.json(data ?? []);
  },
);

export const POST = orgRoute(
  {
    roles: STANDARDS_ROLES,
    body: z.object({
      orgId: uuid,
      caseId: uuid,
      kind: z.enum(["fine", "service_hours", "education", "probation", "other"]),
      description: z.string().trim().min(1).max(500),
      amount: z.number().positive().max(100000).optional(),
      hours: z.number().positive().max(1000).optional(),
      dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }),
  },
  async ({ supabase, user, orgId, body }) => {
    const caseRow = await caseForOfficer(supabase, orgId, body.caseId, user.id);
    if (!caseRow) return jsonError(CASE_UNAVAILABLE, 404);
    if (body.kind === "fine" && !body.amount) return jsonError("A fine needs an amount", 400);
    if (body.kind === "fine" && !caseRow.respondent_id) return jsonError("Link the case to a member before adding a fine", 400);

    let paymentId: string | null = null;
    if (body.kind === "fine") {
      // Charges are written by finance roles; the caller is already checked as a
      // standards officer, so the server creates the charge.
      const service = await createServiceClient();
      let { data: item, error: itemErr } = await service
        .from("payment_items")
        .select("id")
        .eq("org_id", orgId)
        .eq("title", "Standards fine")
        .order("created_at")
        .limit(1)
        .maybeSingle();
      if (!item && !itemErr) {
        ({ data: item, error: itemErr } = await service
          .from("payment_items")
          .insert({ org_id: orgId, title: "Standards fine", category: "other", amount: 0 })
          .select("id")
          .single());
      }
      if (itemErr || !item) return jsonError("Couldn't create the charge. Try again.", 500);
      const { data: payment, error: payErr } = await service
        .from("payments")
        .insert({
          org_id: orgId,
          member_id: caseRow.respondent_id,
          payment_item_id: item.id,
          amount: body.amount,
          status: "pending",
          due_date: body.dueDate ?? null,
          notes: "Standards fine",
        })
        .select("id")
        .single();
      if (payErr) return jsonError(`Couldn't create the charge: ${payErr.message}`, 500);
      paymentId = String(payment.id);
    }

    const { data, error } = await supabase
      .from("sanction_obligations")
      .insert({
        org_id: orgId,
        case_id: body.caseId,
        member_id: caseRow.respondent_id,
        kind: body.kind,
        description: body.description,
        amount: body.amount ?? null,
        hours: body.hours ?? null,
        due_date: body.dueDate ?? null,
        payment_id: paymentId,
        created_by: user.id,
      })
      .select("*")
      .single();
    if (error) {
      // Without this the member keeps a charge no case explains, and trying
      // again charges them twice.
      if (paymentId) {
        const service = await createServiceClient();
        const { error: undoErr } = await service.from("payments").delete().eq("id", paymentId).eq("org_id", orgId);
        if (undoErr) {
          logError("standards.obligations undo charge", undoErr);
          return jsonError("The charge was added to the member's dues, but the fine couldn't be saved on the case. Ask the treasurer to remove the charge before trying again.", 500);
        }
      }
      return jsonError(error.message, 500);
    }
    return NextResponse.json(data, { status: 201 });
  },
);

export const PATCH = orgRoute(
  {
    roles: STANDARDS_ROLES,
    body: z.object({ orgId: uuid, id: uuid, status: z.enum(["open", "done", "waived"]) }),
  },
  async ({ supabase, user, orgId, body }) => {
    const { data: current, error: findError } = await supabase
      .from("sanction_obligations")
      .select("case_id")
      .eq("id", body.id)
      .eq("org_id", orgId)
      .maybeSingle();
    if (findError) throw findError;
    if (!current || !(await caseForOfficer(supabase, orgId, String(current.case_id), user.id))) {
      return jsonError("Not found, or you can't change your own obligations", 404);
    }

    const { data, error } = await supabase
      .from("sanction_obligations")
      .update({
        status: body.status,
        completed_at: body.status === "open" ? null : new Date().toISOString(),
        verified_by: body.status === "open" ? null : user.id,
      })
      .eq("id", body.id)
      .eq("org_id", orgId)
      .select("*, standards_cases(status)")
      .maybeSingle();
    if (error) return jsonError(error.message, 500);
    if (!data) return jsonError("Not found, or you can't change your own obligations", 404);
    return NextResponse.json(data);
  },
);
