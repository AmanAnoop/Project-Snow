import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAnyPermission } from "@/app/api/events/permission-check";
import { asksSafety, missingSafetyAnswer, type ApprovalSentTo } from "@/lib/event-safety";
import { notify } from "@/lib/notifications";
import { getStoredFeatureFlags, resolveOrgFeatureFlags } from "@/lib/platform-feature-flags";

/** Whether this chapter has the fast "New event" page (`fast_events`). */
export async function fastEventsOn(service: SupabaseClient, orgId: string): Promise<boolean> {
  const [flags, org] = await Promise.all([
    getStoredFeatureFlags(service),
    service.from("organizations").select("settings").eq("id", orgId).maybeSingle(),
  ]);
  if (org.error || !org.data) return false;
  return resolveOrgFeatureFlags(flags, [org.data.settings]).fast_events === true;
}

const fastBody = z.object({
  orgId: z.string().uuid(),
  /** Made once per event by the page, so a repeated tap makes nothing twice. */
  clientKey: z.string().uuid(),
  title: z.string().trim().min(1, "Give the event a name.").max(200),
  type: z.string().min(1).max(60),
  startsAt: z.string().datetime({ offset: true, message: "Pick a date and time." }),
  endsAt: z.string().datetime({ offset: true }).nullish(),
  alcohol: z.boolean().nullish(),
  offCampus: z.boolean().nullish(),
  expectedAttendance: z.number().int().min(1).max(100_000).nullish(),
}).refine((b) => !b.endsAt || new Date(b.endsAt) > new Date(b.startsAt), { message: "The end is before the start." });

/**
 * What a fast event needs before it is saved: the chapter's switch, permission
 * to manage events, and an answer to every safety question.
 */
export async function checkFastEvent(
  supabase: SupabaseClient,
  service: SupabaseClient,
  body: unknown,
): Promise<{ refused: NextResponse } | { refused: null; clientKey: string }> {
  const refuse = (error: string, status: number) => ({ refused: NextResponse.json({ error }, { status }) });
  const parsed = fastBody.safeParse(body);
  if (!parsed.success) return refuse(parsed.error.issues[0]?.message ?? "Check the event and try again.", 400);
  const input = parsed.data;

  const denied = await requireAnyPermission(supabase, input.orgId, ["manage_events"]);
  if (denied) return { refused: denied };
  if (!(await fastEventsOn(service, input.orgId))) return refuse("This feature is not enabled for your organization", 403);

  const question = missingSafetyAnswer(input.type, {
    alcohol: input.alcohol ?? null,
    offCampus: input.offCampus ?? null,
    people: input.expectedAttendance ?? null,
  });
  if (asksSafety(input.type) && question) return refuse(`Answer this first: ${question}`, 400);
  return { refused: null, clientKey: input.clientKey };
}

/**
 * Tells the president (and the advisor, who also signs off) that an event is
 * waiting. Says who was really told, so the page never claims more.
 */
export async function sendForApproval(
  service: SupabaseClient,
  event: { id: string; org_id: string; title: string },
  actorId: string,
): Promise<ApprovalSentTo> {
  const { data: members, error } = await service
    .from("org_members")
    .select("user_id, role")
    .eq("org_id", event.org_id)
    .eq("status", "active")
    .in("role", ["president", "owner", "advisor"]);
  if (error) {
    console.error("[events] approvers not loaded", error.code, error.message);
    return "nobody";
  }
  const idsOf = (role: string) => (members ?? []).filter((m) => m.role === role && m.user_id).map((m) => String(m.user_id));
  const presidents = idsOf("president");
  const deciders = presidents.length ? presidents : idsOf("owner");
  if (deciders.includes(actorId)) return "you";
  if (!deciders.length) return "nobody";

  const message = {
    orgId: event.org_id,
    type: "general",
    title: "An event needs your approval",
    body: `${event.title} is held until its risk checklist is approved.`,
    link: `/events/${event.id}`,
    dedupeKey: `event-approval:${event.id}`,
  };
  try {
    const told = await notify({ ...message, to: { userIds: deciders } }, { service });
    const advisors = idsOf("advisor").filter((id) => id !== actorId);
    if (advisors.length) await notify({ ...message, to: { userIds: advisors } }, { service });
    if (told.sent.in_app + told.sent.push === 0) return "nobody";
  } catch (cause) {
    console.error("[events] approval alert not sent", cause);
    return "nobody";
  }
  return presidents.length ? "president" : "owner";
}
