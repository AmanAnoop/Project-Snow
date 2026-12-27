import { collectPages, cronJob, notifyOnce } from "@/lib/cron-auth";
import { formRemindersOn, remindsToday } from "@/lib/cron-form-reminders";
import { resolveTimeZone, todayInZone } from "@/lib/datetime";

export const GET = cronJob("forms-due", async (supabase) => {
  const orgs = await collectPages((first, last) => supabase.from("organizations")
    .select("id, timezone, settings").order("id").range(first, last));
  const now = new Date();
  let reminded = 0;

  for (const org of orgs) {
    if (!formRemindersOn(org.settings)) continue;
    const zone = resolveTimeZone(org.timezone);
    const today = todayInZone(zone, now);
    const required = await collectPages((first, last) => supabase.from("forms")
      .select("id, title, due_date, created_at").eq("org_id", org.id).eq("is_required", true).order("id").range(first, last));
    const forms = required.filter((form) => remindsToday({
      dueDate: form.due_date,
      createdDay: form.created_at ? todayInZone(zone, new Date(form.created_at)) : null,
    }, today));
    if (!forms.length) continue;
    const members = await collectPages((first, last) => supabase.from("member_profiles")
      .select("id, user_id").eq("org_id", org.id).in("membership_status", ["active", "new_member"])
      .not("user_id", "is", null).order("id").range(first, last));

    for (let offset = 0; offset < members.length; offset += 100) {
      const batch = members.slice(offset, offset + 100);
      const responses = await collectPages((first, last) => supabase.from("form_responses")
        .select("form_id, member_id, forms!inner(org_id, is_required)")
        .eq("forms.org_id", org.id).eq("forms.is_required", true)
        .in("member_id", batch.map(({ id }) => id)).is("superseded_at", null).order("id").range(first, last));
      const submitted = new Set(responses.map(({ member_id, form_id }) => `${member_id}:${form_id}`));
      for (const member of batch) {
        const missing = forms.filter((form) => !submitted.has(`${member.id}:${form.id}`));
        if (!missing.length) continue;
        const titles = missing.slice(0, 3).map((form) => form.title).join(", ");
        const more = missing.length > 3 ? ` +${missing.length - 3} more` : "";
        if (await notifyOnce(supabase, "forms-due", today, {
          orgId: org.id,
          userId: member.user_id,
          type: "form_missing",
          title: "Form completion reminder",
          body: `Please complete: ${titles}${more}`,
          link: missing.length === 1 ? `/forms/${missing[0].id}/fill` : "/forms",
        })) reminded += 1;
      }
    }
  }
  return { reminded, orgsScanned: orgs.length, at: now.toISOString() };
});
