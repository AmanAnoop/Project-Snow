import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/supabase/paging";
import { formAudience, formSigners, isFormOverdue, type SignerEntry, type FormAudience } from "@/lib/form-signers";

export interface FormSignerReport {
  form: { id: string; title: string; due_date: string | null; is_required: boolean; event_id: string | null };
  event: { id: string; title: string; starts_at: string } | null;
  audience: FormAudience;
  signed: SignerEntry[];
  notSigned: SignerEntry[];
  overdue: boolean;
}

interface MemberRow { id: string; full_name: string | null; user_id: string | null; membership_status: string | null }

/**
 * Signed / not signed for one form of the organization (null when it isn't the org's).
 * Check first that the person manages forms: `service` reads who has answered,
 * never what, so nobody who signed is listed or reminded as missing.
 */
export async function loadFormSigners(
  supabase: SupabaseClient,
  service: SupabaseClient,
  orgId: string,
  formId: string,
  timeZone: string,
): Promise<FormSignerReport | null> {
  const { data: form, error: formError } = await supabase
    .from("forms")
    .select("id, title, due_date, is_required, event_id")
    .eq("id", formId)
    .eq("org_id", orgId)
    .maybeSingle();
  if (formError) throw formError;
  if (!form) return null;

  const [members, responses, going, event] = await Promise.all([
    fetchAllRows<MemberRow>(() => supabase.from("member_profiles").select("id, full_name, user_id, membership_status").eq("org_id", orgId)),
    fetchAllRows<{ id: string; member_id: string | null; submitted_at: string | null }>(() =>
      service.from("form_responses").select("id, member_id, submitted_at").eq("form_id", formId).is("superseded_at", null)),
    form.event_id
      ? fetchAllRows<{ id: string; member_id: string | null }>(() =>
        supabase.from("event_rsvps").select("id, member_id").eq("event_id", form.event_id).eq("status", "going"))
      : { data: [], error: null },
    form.event_id
      ? supabase.from("events").select("id, title, starts_at").eq("id", form.event_id).maybeSingle()
      : { data: null, error: null },
  ]);

  // A list with some people missing would say who still has to sign, wrongly.
  if (members.error) throw members.error;
  if (responses.error) throw responses.error;
  if (going.error) throw going.error;
  if (event.error) throw event.error;

  const split = formSigners({
    form,
    members: members.data.map((m) => ({ ...m, full_name: m.full_name ?? "Member" })),
    responses: responses.data,
    goingMemberIds: going.data.flatMap((r) => r.member_id ?? []),
  });

  return {
    form: {
      id: String(form.id),
      title: String(form.title),
      due_date: (form.due_date as string | null) ?? null,
      is_required: Boolean(form.is_required),
      event_id: (form.event_id as string | null) ?? null,
    },
    event: (event.data as FormSignerReport["event"]) ?? null,
    audience: formAudience(form),
    signed: split.signed,
    notSigned: split.notSigned,
    overdue: isFormOverdue(form, timeZone),
  };
}
