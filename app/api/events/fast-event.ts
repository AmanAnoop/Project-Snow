import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAnyPermission } from "@/app/api/events/permission-check";
import { asksSafety, EVENT_TYPES, missingSafetyAnswer, type ApprovalSentTo } from "@/lib/event-safety";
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
  type: z.enum(EVENT_TYPES, { errorMap: () => ({ message: "That kind of event can't be saved yet. Pick another kind." }) }),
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
 * Tells the president (or the owner, when there is no president) and the
 * advisor, who also signs off, that an event is waiting. Whoever made the
 * event is never told about their own event, but the other approvers still
 * are. Says who was really told, so the page never claims more. Safe to call
 * again for the same event: an alert already sent is not sent twice.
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
  const idsOf = (role: string) => [...new Set((members ?? []).filter((m) => m.role === role && m.user_id).map((m) => String(m.user_id)))];
  const presidents = idsOf("president");
  const deciders = presidents.length ? presidents : idsOf("owner");
  const creatorDecides = deciders.includes(actorId);
  const otherDeciders = deciders.filter((id) => id !== actorId);
  const advisors = idsOf("advisor").filter((id) => id !== actorId);
  if (!creatorDecides && !otherDeciders.length) return "nobody";

  const message = {
    orgId: event.org_id,
    type: "general",
    title: "An event needs your approval",
    body: `${event.title} is held until its risk checklist is approved.`,
    link: `/events/${event.id}`,
    dedupeKey: `event-approval:${event.id}`,
  };
  // Told now, or told on an earlier try. An alert is recorded once per person
  // before it is sent, so a record alone proves nothing: only one marked sent does.
  const reached = async (r: Awaited<ReturnType<typeof notify>>, userIds: string[]) => {
    if (r.sent.in_app + r.sent.push > 0) return true;
    if (r.skipped === 0 || r.error) return false;
    const { data, error: readError } = await service.from("message_deliveries")
      .select("id").eq("dedupe_key", message.dedupeKey).eq("channel", "in_app").eq("status", "sent")
      .in("user_id", userIds).limit(1);
    return !readError && (data?.length ?? 0) > 0;
  };
  try {
    const decidersTold = otherDeciders.length
      ? await reached(await notify({ ...message, to: { userIds: otherDeciders } }, { service }), otherDeciders)
      : false;
    const advisorsTold = advisors.length
      ? await reached(await notify({ ...message, to: { userIds: advisors } }, { service }), advisors)
      : false;
    if (creatorDecides) return advisorsTold ? "you_and_advisor" : "you";
    if (!decidersTold) return "nobody";
  } catch (cause) {
    console.error("[events] approval alert not sent", cause);
    return creatorDecides ? "you" : "nobody";
  }
  return presidents.length ? "president" : "owner";
}
