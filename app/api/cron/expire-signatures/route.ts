import { logError } from "@/lib/api/errors";
import { collectPages, cronJob, notifyOnce } from "@/lib/cron-auth";
import { resolveTimeZone, todayInZone } from "@/lib/datetime";

type Renewal = { id: string; org_id: string; form_id: string | null; title: string; member_profiles: { user_id: string | null } | Array<{ user_id: string | null }> | null };

/** Ends signatures and waivers after their last day, and asks each person once to sign again. */
export const GET = cronJob("expire-signatures", async (supabase) => {
  const now = new Date();
  const orgs = await collectPages((first, last) => supabase.from("organizations").select("id, timezone").order("id").range(first, last));
  for (const org of orgs) {
    const { error } = await supabase.rpc("expire_signatures", { p_org_id: org.id, p_today: todayInZone(resolveTimeZone(org.timezone), now) });
    if (error) throw error;
  }

  // Also the ones an earlier run couldn't reach.
  const waiting = await collectPages<Renewal>((first, last) => supabase.from("signature_renewals")
    .select("id, org_id, form_id, title, member_profiles(user_id)").is("asked_at", null).order("id").range(first, last));
  let asked = 0;
  let failed = 0;
  for (const renewal of waiting) {
    const userId = [renewal.member_profiles].flat()[0]?.user_id;
    try {
      if (userId) {
        await notifyOnce(supabase, "expire-signatures", renewal.id, {
          orgId: renewal.org_id, userId, type: "form_missing",
          title: `Sign again: ${renewal.title}`, body: "Your earlier signature has expired.",
          link: renewal.form_id ? `/forms/${renewal.form_id}/fill` : "/waivers",
        });
        asked += 1;
      }
      // Someone without an account sees it in the lists, once they join.
      const { error } = await supabase.from("signature_renewals").update({ asked_at: now.toISOString() }).eq("id", renewal.id);
      if (error) throw error;
    } catch (err) {
      failed += 1;
      logError("expire-signatures.ask", err);
    }
  }
  if (failed) throw new Error(`${failed} ${failed === 1 ? "request" : "requests"} to sign again could not be sent. They are tried again in the next run.`);
  return { asked, orgsScanned: orgs.length, at: now.toISOString() };
});
