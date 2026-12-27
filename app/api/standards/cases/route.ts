import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { dbError, logError } from "@/lib/api/errors";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import {
  CASE_UNAVAILABLE,
  caseForOfficer,
  namesAnyOf,
  ownMemberIds,
  STANDARDS_ROLES,
  type NamedPeople,
} from "@/lib/standards-access";

const NAMES_YOU = "Someone named in a case can't handle it. Ask another officer to record this one.";
const NOT_ON_ROSTER = "Someone you chose isn't on the roster anymore. Refresh and choose again.";

const caseType = z.enum(["attendance", "dues", "conduct", "other"]);
// "appealed" comes only with an appeal (/api/standards/appeals).
const status = z.enum(["open", "hearing_scheduled", "resolved", "closed"]);
const text = z.string().max(20_000);
const people = z.array(uuid).max(50);
const hearingDate = z.string().max(40).nullish();

async function allOnRoster(supabase: SupabaseClient, orgId: string, ids: string[]): Promise<boolean> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return true;
  const { data, error } = await supabase.from("member_profiles").select("id").eq("org_id", orgId).in("id", wanted);
  if (error) throw error;
  return (data ?? []).length === wanted.length;
}

/** Cases the caller may read, without any that name them. */
export const GET = orgRoute({ query: z.object({ org_id: uuid }) }, async ({ supabase, user, orgId }) => {
  const { data, error } = await supabase
    .from("standards_cases")
    .select("*")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });
  if (error) return dbError(error, { where: "standards.cases.list", fallback: "Couldn't load cases. Try again." });

  const mine = await ownMemberIds(supabase, orgId, user.id);
  return NextResponse.json(((data ?? []) as NamedPeople[]).filter((row) => !namesAnyOf(row, mine)));
});

export const POST = orgRoute(
  {
    roles: STANDARDS_ROLES,
    body: z.object({
      orgId: uuid,
      respondentId: uuid.or(z.literal("")).nullish(),
      respondentName: z.string().trim().max(200).nullish(),
      namedMemberIds: people.optional(),
      caseType: caseType.optional(),
      description: text.trim().min(1),
      hearingDate,
      notes: text.nullish(),
      panelLevel: z.string().max(40).nullish(),
      panelMemberIds: people.optional(),
      incidentReportId: uuid.or(z.literal("")).nullish(),
    }),
  },
  async ({ supabase, user, orgId, body }) => {
    const respondentId = body.respondentId || null;
    const named = [...new Set(body.namedMemberIds ?? [])].filter((id) => id !== respondentId);
    const panel = body.panelMemberIds ?? [];
    const who = { respondent_id: respondentId, named_member_ids: named };

    if (namesAnyOf(who, await ownMemberIds(supabase, orgId, user.id))) return jsonError(NAMES_YOU, 403);
    if (namesAnyOf(who, panel)) return jsonError("Choose someone who isn't named in the case to meet with the respondent.", 400);
    if (!(await allOnRoster(supabase, orgId, [...named, ...panel, ...(respondentId ? [respondentId] : [])]))) {
      return jsonError(NOT_ON_ROSTER, 400);
    }

    const { data: caseRow, error } = await supabase
      .from("standards_cases")
      .insert({
        org_id: orgId,
        respondent_id: respondentId,
        respondent_name: body.respondentName || null,
        ...(named.length > 0 ? { named_member_ids: named } : {}),
        case_type: body.caseType ?? "conduct",
        description: body.description,
        hearing_date: body.hearingDate || null,
        notes: body.notes || null,
        panel_level: body.panelLevel || null,
        panel_member_ids: panel,
        incident_report_id: body.incidentReportId || null,
        status: "open",
      })
      .select()
      .single();
    if (error) return dbError(error, { where: "standards.cases.create", fallback: "Couldn't create the case. Try again." });

    // An incident referred to standards is marked as such.
    if (body.incidentReportId) {
      await supabase.from("incident_reports").update({ status: "referred" }).eq("id", body.incidentReportId).eq("org_id", orgId);
    }

    const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle();
    // More officers read the activity log than read cases, so it doesn't say who a case is about.
    const { error: auditError } = await supabase.from("audit_logs").insert({
      org_id: orgId,
      actor_id: user.id,
      actor_name: profile?.full_name ?? user.email,
      action: "standards_case_created",
      resource_type: "standards_cases",
      resource_id: caseRow.id,
      metadata: { case_type: body.caseType ?? "conduct" },
    });
    if (auditError) logError("standards.cases.create audit", auditError);

    return NextResponse.json(caseRow, { status: 201 });
  },
);

export const PATCH = orgRoute(
  {
    roles: STANDARDS_ROLES,
    body: z.object({
      orgId: uuid,
      caseId: uuid,
      sanctions: z.array(z.string().max(200)).max(50).optional(),
      restorativeActions: z.array(z.object({
        action: z.string().max(500),
        dueDate: z.string().max(40).nullish(),
        completed: z.boolean().optional(),
      })).max(100).optional(),
      status: status.optional(),
      notes: text.nullish(),
      hearingDate,
      namedMemberIds: people.optional(),
    }),
  },
  async ({ supabase, user, orgId, body }) => {
    const current = await caseForOfficer(supabase, orgId, body.caseId, user.id);
    if (!current) return jsonError(CASE_UNAVAILABLE, 404);

    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (body.sanctions !== undefined) updates.sanctions = body.sanctions;
    if (body.restorativeActions !== undefined) updates.restorative_actions = body.restorativeActions;
    if (body.status !== undefined) {
      updates.status = body.status;
      if (body.status === "resolved" || body.status === "closed") {
        updates.resolved_at = new Date().toISOString();
      }
    }
    if (body.notes !== undefined) updates.notes = body.notes;
    // The page has always sent this when scheduling a hearing; it was dropped.
    if (body.hearingDate !== undefined) updates.hearing_date = body.hearingDate || null;
    if (body.namedMemberIds !== undefined) {
      const named = [...new Set(body.namedMemberIds)].filter((id) => id !== current.respondent_id);
      if (namesAnyOf({ named_member_ids: named }, await ownMemberIds(supabase, orgId, user.id))) return jsonError(NAMES_YOU, 403);
      // Someone already on the case may have left the roster; only new names are checked.
      const added = named.filter((id) => !(current.named_member_ids ?? []).includes(id));
      if (!(await allOnRoster(supabase, orgId, added))) return jsonError(NOT_ON_ROSTER, 400);
      updates.named_member_ids = named;
      // Nobody named in the case meets with the respondent.
      const panel = current.panel_member_ids ?? [];
      if (panel.some((id) => named.includes(id))) updates.panel_member_ids = panel.filter((id) => !named.includes(id));
    }

    const { data: updated, error } = await supabase
      .from("standards_cases")
      .update(updates)
      .eq("id", body.caseId)
      .eq("org_id", orgId)
      .select()
      .maybeSingle();
    if (error) return dbError(error, { where: "standards.cases.update", fallback: "Couldn't update the case. Try again." });
    if (!updated) return jsonError(CASE_UNAVAILABLE, 404);

    const { error: auditError } = await supabase.from("audit_logs").insert({
      org_id: orgId,
      actor_id: user.id,
      action: "standards_case_updated",
      resource_type: "standards_cases",
      resource_id: body.caseId,
      metadata: { fields: Object.keys(updates) },
    });
    if (auditError) logError("standards.cases.update audit", auditError);

    return NextResponse.json(updated);
  },
);
