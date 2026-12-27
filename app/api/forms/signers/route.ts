import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAnyPermission } from "@/lib/api-org-role";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { createServiceClient } from "@/lib/supabase/server";
import { FORM_MANAGERS, formSigners, isFormOverdue } from "@/lib/form-signers";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { fetchAllRows } from "@/lib/supabase/paging";

/**
 * Officers: signed / still-to-sign counts for every required or event form,
 * and whether each is overdue in the chapter's time zone.
 */
export const GET = orgRoute({ query: z.object({ org_id: uuid }) }, async ({ supabase, orgId }) => {
  const denied = await requireAnyPermission(supabase, orgId, FORM_MANAGERS);
  if (denied) return denied;
  const timeZone = await loadOrgTimeZone(supabase, orgId);

  const forms = await fetchAllRows<{ id: string; is_required: boolean | null; event_id: string | null; due_date: string | null }>(() =>
    supabase.from("forms").select("id, is_required, event_id, due_date").eq("org_id", orgId));
  if (forms.error) throw forms.error;
  const tracked = forms.data.filter((f) => f.is_required || f.event_id);
  if (tracked.length === 0) return NextResponse.json({ forms: {} });

  const eventIds = [...new Set(tracked.map((f) => f.event_id).filter(Boolean))] as string[];
  // The server reads who has answered, never what, so the counts are the whole chapter's.
  const service = await createServiceClient();
  const [members, responses, going] = await Promise.all([
    fetchAllRows<{ id: string; full_name: string | null; membership_status: string | null }>(() =>
      supabase.from("member_profiles").select("id, full_name, membership_status").eq("org_id", orgId)),
    fetchAllRows<{ id: string; form_id: string; member_id: string | null }>(() =>
      service.from("form_responses").select("id, form_id, member_id").in("form_id", tracked.map((f) => f.id)).is("superseded_at", null)),
    eventIds.length
      ? fetchAllRows<{ id: string; event_id: string; member_id: string | null }>(() =>
        supabase.from("event_rsvps").select("id, event_id, member_id").in("event_id", eventIds).eq("status", "going"))
      : { data: [], error: null },
  ]);

  if (members.error) throw members.error;
  if (responses.error) throw responses.error;
  if (going.error) throw going.error;

  const memberRows = members.data.map((m) => ({ ...m, full_name: m.full_name ?? "" }));
  const out: Record<string, { signed: number; notSigned: number; overdue: boolean }> = {};
  for (const f of tracked) {
    const split = formSigners({
      form: f,
      members: memberRows,
      responses: responses.data.filter((r) => r.form_id === f.id),
      goingMemberIds: going.data.filter((g) => g.event_id === f.event_id).flatMap((g) => g.member_id ?? []),
    });
    out[String(f.id)] = {
      signed: split.signed.length,
      notSigned: split.notSigned.length,
      overdue: isFormOverdue(f, timeZone) && split.notSigned.length > 0,
    };
  }
  return NextResponse.json({ forms: out });
});
