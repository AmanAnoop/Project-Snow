import { NextResponse } from "next/server";
import { z } from "zod";
import { dbError } from "@/lib/api/errors";
import { getMemberRole } from "@/lib/api-org-role";
import { getStoredFeatureFlags, resolveOrgFeatureFlags } from "@/lib/platform-feature-flags";
import { createClient, createServiceClient } from "@/lib/supabase/server";

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("request"), orgId: z.string().min(1), eventId: z.string().min(1), reason: z.string().trim().min(1).max(500) }),
  z.object({ action: z.literal("decide"), orgId: z.string().min(1), absenceId: z.string().min(1), approve: z.boolean() }),
]);
const DAY = 86_400_000;

/** A signed-in member of a chapter that has `absences` switched on. */
async function member(orgId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { refused: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!(await getMemberRole(supabase, user.id, orgId))) return { refused: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  const org = await supabase.from("organizations").select("settings").eq("id", orgId).maybeSingle();
  const flags = await getStoredFeatureFlags(await createServiceClient());
  const on = !org.error && resolveOrgFeatureFlags(flags, [org.data?.settings]).absences === true;
  return { supabase, user, on };
}

export async function GET(request: Request) {
  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });
  const { supabase, user, on, refused } = await member(orgId);
  if (refused) return refused;
  if (!on) return NextResponse.json({ on: false });

  const now = Date.now();
  const [officer, mine, events, absences] = await Promise.all([
    supabase.rpc("has_permission", { p_org_id: orgId, p_permission: "manage_events" }),
    supabase.from("member_profiles").select("id").eq("org_id", orgId).eq("user_id", user.id).maybeSingle(),
    // Events to ask about: the last two weeks and the next two months.
    supabase.from("events").select("id, title, starts_at").eq("org_id", orgId)
      .gte("starts_at", new Date(now - 14 * DAY).toISOString()).lte("starts_at", new Date(now + 60 * DAY).toISOString())
      .order("starts_at").limit(100),
    // The database shows a member their own, and those who run events everyone's.
    supabase.from("event_absences").select("id, event_id, member_id, reason, status, events(title, starts_at), member_profiles(full_name)")
      .eq("org_id", orgId).order("created_at", { ascending: false }).limit(100),
  ]);
  if (events.error || absences.error) return dbError((events.error ?? absences.error)!, { where: "absences.GET" });
  return NextResponse.json({
    on: true,
    canDecide: officer.data === true,
    memberId: (mine.data as { id?: string } | null)?.id ?? null,
    events: events.data ?? [],
    absences: absences.data ?? [],
  });
}

export async function POST(request: Request) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose an event and say why." }, { status: 400 });
  const input = parsed.data;
  const { supabase, on, refused } = await member(input.orgId);
  if (refused) return refused;
  if (!on) return NextResponse.json({ error: "Excused absences aren't switched on for this chapter." }, { status: 403 });

  // The event, or the request, has to be the named chapter's: its switch is the one checked above.
  const target = input.action === "request"
    ? await supabase.from("events").select("id").eq("id", input.eventId).eq("org_id", input.orgId).maybeSingle()
    : await supabase.from("event_absences").select("id").eq("id", input.absenceId).eq("org_id", input.orgId).maybeSingle();
  if (target.error) return dbError(target.error, { where: "absences.target" });
  if (!target.data) return NextResponse.json({ error: "That isn't in this chapter." }, { status: 404 });

  const { error } = input.action === "request"
    ? await supabase.rpc("request_absence", { p_event_id: input.eventId, p_reason: input.reason })
    : await supabase.rpc("decide_absence", { p_absence_id: input.absenceId, p_approve: input.approve });
  if (error) return dbError(error, { where: `absences.${input.action}` });
  return NextResponse.json({ ok: true });
}
