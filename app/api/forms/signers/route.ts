import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAnyPermission } from "@/lib/api-org-role";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { createServiceClient } from "@/lib/supabase/server";
import { FORM_MANAGERS, formSigners, isFormOverdue } from "@/lib/form-signers";
import { loadOrgTimeZone } from "@/lib/org-time-zone";

/**
 * Officers: signed / still-to-sign counts for every required or event form,
 * and whether each is overdue in the chapter's time zone.
 */
export const GET = orgRoute({ query: z.object({ org_id: uuid }) }, async ({ supabase, orgId }) => {
  const denied = await requireAnyPermission(supabase, orgId, FORM_MANAGERS);
  if (denied) return denied;
  const timeZone = await loadOrgTimeZone(supabase, orgId);

  const { data: forms } = await supabase
    .from("forms")
    .select("id, is_required, event_id, due_date")
    .eq("org_id", orgId);
  const tracked = (forms ?? []).filter((f) => f.is_required || f.event_id);
  if (tracked.length === 0) return NextResponse.json({ forms: {} });

  const eventIds = [...new Set(tracked.map((f) => f.event_id).filter(Boolean))] as string[];
  // The server reads who has answered, never what, so the counts are the whole chapter's.
  const service = await createServiceClient();
  const [members, responses, going] = await Promise.all([
    supabase.from("member_profiles").select("id, full_name, user_id, membership_status").eq("org_id", orgId),
    service.from("form_responses").select("form_id, member_id").in("form_id", tracked.map((f) => f.id)),
    eventIds.length
      ? supabase.from("event_rsvps").select("event_id, member_id").in("event_id", eventIds).eq("status", "going")
      : Promise.resolve({ data: [] as Array<{ event_id: string; member_id: string | null }> }),
  ]);

  const failed = members.error ?? responses.error;
  if (failed) throw failed;

  const memberRows = (members.data ?? []).map((m) => ({
    id: String(m.id), full_name: String(m.full_name ?? ""), membership_status: (m.membership_status as string | null) ?? null,
  }));
  const out: Record<string, { signed: number; notSigned: number; overdue: boolean }> = {};
  for (const f of tracked) {
    const split = formSigners({
      form: f,
      members: memberRows,
      responses: (responses.data ?? []).filter((r) => r.form_id === f.id).map((r) => ({ member_id: r.member_id as string | null })),
      goingMemberIds: (going.data ?? []).filter((g) => g.event_id === f.event_id && g.member_id).map((g) => String(g.member_id)),
    });
    out[String(f.id)] = {
      signed: split.signed.length,
      notSigned: split.notSigned.length,
      overdue: isFormOverdue(f, timeZone) && split.notSigned.length > 0,
    };
  }
  return NextResponse.json({ forms: out });
});
