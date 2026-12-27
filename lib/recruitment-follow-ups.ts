import type { SupabaseClient } from "@supabase/supabase-js";
import { collectPages, notifyOnce } from "@/lib/cron-auth";
import { stageOf } from "@/lib/recruitment";

/**
 * Reminders to follow up with a recruit who has gone quiet: a week since the
 * latest thing on their timeline or change of stage, while they have no bid or
 * outcome, then once for each further week. Archived recruits are left out. They go to the member assigned as follow-up owner, or, if there
 * is none who is active, to the recruitment chair (then the president or owner).
 *
 * For a daily scheduled job, run with the service key.
 */

const QUIET_DAYS = 7;
const DAY = 86_400_000;
const FALLBACK_ROLES = [["recruitment_chair"], ["president", "owner"]];
/** Stages still waiting on the chapter. */
const WAITING = new Set(["lead", "met", "invited", "bid_voted"]);

interface Lead {
  id: string;
  org_id: string;
  full_name: string;
  stage: string | null;
  status: string | null;
  created_at: string;
  stage_changed_at: string | null;
}

export async function sendFollowUpReminders(service: SupabaseClient, now = new Date()) {
  const cutoff = new Date(now.getTime() - QUIET_DAYS * DAY).toISOString();
  const leads = (await collectPages<Lead>((first, last) => service
    .from("pnm_leads")
    .select("id, org_id, full_name, stage, status, created_at, stage_changed_at")
    .lt("created_at", cutoff).is("archived_at", null).order("id").range(first, last))).filter((l) => WAITING.has(stageOf(l)));

  let notified = 0;
  for (const orgId of [...new Set(leads.map((l) => l.org_id))]) {
    const mine = leads.filter((l) => l.org_id === orgId);
    const members = await collectPages<{ user_id: string; role: string }>((first, last) => service
      .from("org_members").select("user_id, role").eq("org_id", orgId).eq("status", "active").order("id").range(first, last));
    const active = new Set(members.map((m) => m.user_id));
    const fallback = FALLBACK_ROLES.map((roles) => members.filter((m) => roles.includes(m.role)).map((m) => m.user_id))
      .find((ids) => ids.length) ?? [];

    for (let i = 0; i < mine.length; i += 100) {
      const batch = mine.slice(i, i + 100);
      const ids = batch.map((l) => l.id);
      const events = await collectPages<{ entity_id: string; created_at: string }>((first, last) => service
        .from("activity_events").select("entity_id, created_at")
        .eq("org_id", orgId).eq("entity_type", "pnm").in("entity_id", ids)
        .order("id").range(first, last));
      const latest = new Map<string, number>();
      for (const e of events) latest.set(e.entity_id, Math.max(latest.get(e.entity_id) ?? 0, Date.parse(e.created_at)));

      const owners = await collectPages<{ pnm_id: string; member_id: string }>((first, last) => service
        .from("pnm_relationships").select("pnm_id, member_id")
        .in("pnm_id", ids).eq("is_follow_up_owner", true).order("id").range(first, last));
      const profiles = owners.length
        ? await collectPages<{ id: string; user_id: string | null }>((first, last) => service
            .from("member_profiles").select("id, user_id").eq("org_id", orgId)
            .in("id", owners.map((o) => o.member_id)).order("id").range(first, last))
        : [];

      for (const lead of batch) {
        const since = Math.max(Date.parse(lead.created_at), Date.parse(lead.stage_changed_at ?? lead.created_at), latest.get(lead.id) ?? 0);
        const weeks = Math.floor((now.getTime() - since) / (QUIET_DAYS * DAY));
        if (weeks < 1) continue;
        const assigned = profiles.find((p) => p.id === owners.find((o) => o.pnm_id === lead.id)?.member_id)?.user_id;
        for (const userId of assigned && active.has(assigned) ? [assigned] : fallback) {
          const sent = await notifyOnce(service, "pnm-follow-ups", `${lead.id}:${weeks}:${since}`, {
            userId,
            orgId,
            type: "pnm_follow_up",
            title: `Follow up with ${lead.full_name}`,
            body: "Nothing has happened with them for a week.",
            link: "/pnm",
          });
          if (sent) notified += 1;
        }
      }
    }
  }
  return { notified, recruitsChecked: leads.length };
}
