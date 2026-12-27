import type { SupabaseClient } from "@supabase/supabase-js";
import { formAudience, formSigners, isFormOverdue, type SignerEntry, type FormAudience } from "@/lib/form-signers";

export interface FormSignerReport {
  form: { id: string; title: string; due_date: string | null; is_required: boolean; event_id: string | null };
  event: { id: string; title: string; starts_at: string } | null;
  audience: FormAudience;
  signed: SignerEntry[];
  notSigned: SignerEntry[];
  overdue: boolean;
}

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
  const { data: form } = await supabase
    .from("forms")
    .select("id, title, due_date, is_required, event_id")
    .eq("id", formId)
    .eq("org_id", orgId)
    .maybeSingle();
  if (!form) return null;

  const [members, responses, going, event] = await Promise.all([
    supabase.from("member_profiles").select("id, full_name, user_id, membership_status").eq("org_id", orgId),
    service.from("form_responses").select("member_id, submitted_at").eq("form_id", formId),
    form.event_id
      ? supabase.from("event_rsvps").select("member_id").eq("event_id", form.event_id).eq("status", "going")
      : Promise.resolve({ data: [] as Array<{ member_id: string | null }> }),
    form.event_id
      ? supabase.from("events").select("id, title, starts_at").eq("id", form.event_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const failed = members.error ?? responses.error;
  if (failed) throw failed;

  const split = formSigners({
    form,
    members: (members.data ?? []).map((m) => ({
      id: String(m.id),
      full_name: String(m.full_name ?? "Member"),
      user_id: (m.user_id as string | null) ?? null,
      membership_status: (m.membership_status as string | null) ?? null,
    })),
    responses: (responses.data ?? []).map((r) => ({ member_id: r.member_id ? String(r.member_id) : null, submitted_at: r.submitted_at as string | null })),
    goingMemberIds: (going.data ?? []).map((r) => String(r.member_id)).filter((id) => id && id !== "null"),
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
