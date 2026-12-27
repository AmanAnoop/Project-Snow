import { NextResponse } from "next/server";
import { dbError, logError } from "@/lib/api/errors";
import { reminderOutcome } from "@/lib/form-signers";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/paging";
import { createNotification } from "@/lib/notifications";
import { requireAnyPermission } from "@/lib/api-org-role";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, formId } = await request.json();
  if (!orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });

  const denied = await requireAnyPermission(supabase, orgId, ["manage_org_settings", "manage_documents"]);
  if (denied) return denied;

  const { data: requiredForms, error: formsError } = await fetchAllRows<{ id: string; title: string }>(() => {
    const required = supabase.from("forms").select("id, title").eq("org_id", orgId).eq("is_required", true);
    return formId ? required.eq("id", formId) : required;
  });
  if (formsError) return dbError(formsError, { where: "forms.remind.forms" });
  if (!requiredForms.length) {
    return NextResponse.json({ reminded: 0, message: "No required forms to remind about." });
  }

  const formIds = requiredForms.map((f) => f.id);

  // The server reads who has answered, so nobody who already did gets a reminder.
  const service = await createServiceClient();
  const [members, responses] = await Promise.all([
    fetchAllRows<{ id: string; user_id: string | null }>(() => supabase
      .from("member_profiles")
      .select("id, user_id")
      .eq("org_id", orgId)
      .in("membership_status", ["active", "new_member"])),
    fetchAllRows<{ id: string; form_id: string; member_id: string | null }>(() => service
      .from("form_responses")
      .select("id, form_id, member_id")
      .in("form_id", formIds)
      .is("superseded_at", null)),
  ]);
  if (members.error || responses.error) return dbError(members.error ?? responses.error, { where: "forms.remind.answers", fallback: "Couldn't check who has answered. Nobody was reminded. Try again." });

  const submitted = new Set(
    responses.data.map((r) => `${r.form_id}:${r.member_id}`),
  );

  let owing = 0;
  let reminded = 0;
  let noAccount = 0;

  for (const member of members.data) {
    const missing = requiredForms.filter(
      (f) => !submitted.has(`${f.id}:${member.id}`),
    );
    if (!missing.length) continue;
    owing += 1;
    if (!member.user_id) {
      noAccount += 1;
      continue;
    }

    const titles = missing.map((f) => f.title).slice(0, 3).join(", ");
    const more = missing.length > 3 ? ` +${missing.length - 3} more` : "";

    const { error } = await createNotification(service, {
      userId: member.user_id,
      orgId,
      type: "form_missing",
      title: "Form completion reminder",
      body: `Please complete: ${titles}${more}`,
      link: missing.length === 1 ? `/forms/${missing[0].id}/fill` : "/forms",
    });
    if (error) logError("forms.remind.send", error);
    else reminded += 1;
  }
  const { failed, message } = reminderOutcome({ owing, reminded, noAccount });

  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: "form_reminders_sent",
    resource_type: "forms",
    metadata: { reminded, failed, form_ids: formIds },
  });

  // Nobody could be reminded: an error, so the page doesn't show a green tick.
  if (failed > 0 && reminded === 0) return NextResponse.json({ error: message, owing, reminded, failed, noAccount }, { status: 502 });
  return NextResponse.json({ owing, reminded, failed, noAccount, message });
}
