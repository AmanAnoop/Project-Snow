import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/api/errors";
import { checkFastEvent, sendForApproval } from "@/app/api/events/fast-event";
import { requireAnyPermission } from "@/app/api/events/permission-check";
import { readCoHosts, sameCoHosts } from "@/lib/event-cohosts";
import { resolveEventCoverUrl } from "@/lib/event-cover";
import { applyEventBlueprint } from "@/lib/event-hub";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { riskTier } from "@/lib/risk-model";
import { isEventType } from "@/lib/event-safety";
import { parseSuggestedPrice } from "@/lib/event-price";
import { MAX_WEEKLY_REPEATS, weeklyOccurrences } from "@/lib/event-time";

/**
 * A repeated fast tap finishes setup the first try didn't get to, but only
 * once that first try has had time to finish on its own.
 */
const RETRY_SETUP_AFTER_MS = 30_000;

/** True when a saved fast event has the same details as this request. */
function sameFastEvent(made: Record<string, unknown>, details: Record<string, unknown>): boolean {
  const time = (v: unknown) => (v ? new Date(String(v)).getTime() : null);
  return made.title === details.title
    && made.type === details.type
    && time(made.starts_at) === time(details.starts_at)
    && time(made.ends_at) === time(details.ends_at)
    && Boolean(made.alcohol) === Boolean(details.alcohol)
    && Boolean(made.off_campus) === Boolean(details.off_campus)
    && (made.expected_attendance ?? null) === (details.expected_attendance ?? null)
    && sameCoHosts(made.co_host_org_ids, details.co_host_org_ids);
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const orgId = searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const { data, error } = await supabase
    .from("events")
    .select("*, event_rsvps(count)")
    .eq("org_id", orgId)
    .order("starts_at");

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  if (typeof body?.orgId !== "string" || !body.orgId.trim()) {
    return NextResponse.json({ error: "orgId required" }, { status: 400 });
  }
  // The fast page (behind `fast_events`): every safety question answered, and
  // the risk level worked out from the answers only.
  const fast = body?.flow === "fast" ? await checkFastEvent(supabase, await createServiceClient(), body) : null;
  if (fast?.refused) return fast.refused;
  if (!fast) {
    const denied = await requireAnyPermission(supabase, body.orgId, ["manage_events"]);
    if (denied) return denied;
  }
  const {
    orgId, title, type, description, location, address, startsAt, endsAt,
    rsvpEnabled, rsvpLimit, waitlistEnabled, showGuestList, alcohol,
    riskLevel, budgetAmount, dresscode, playlistUrl, theme, isPrivate,
    coverImageUrl, isPointOpportunity, pointValue, pointCategory,
    expectedAttendance, offCampus, repeatWeeks, suggestedPrice, coHostOrgIds,
  } = body;
  // Only kinds of event the database has; anything else would fail on save.
  if (type != null && type !== "" && !isEventType(type)) {
    return NextResponse.json({ error: "That kind of event can't be saved yet. Pick another kind." }, { status: 400 });
  }
  const price = parseSuggestedPrice(suggestedPrice);
  if (!price.ok) return NextResponse.json({ error: price.error }, { status: 400 });
  const coHosts = await readCoHosts(() => createServiceClient(), orgId, coHostOrgIds);
  if (!coHosts.ok) return NextResponse.json({ error: coHosts.error }, { status: coHosts.status });
  // Weekly repeats: the number of weeks including the first (2 to 26).
  const weeks = Number.isInteger(repeatWeeks) && repeatWeeks >= 2
    ? Math.min(MAX_WEEKLY_REPEATS, repeatWeeks as number)
    : 1;

  const attendance = expectedAttendance != null && expectedAttendance !== "" ? Math.max(0, Math.round(Number(expectedAttendance) || 0)) : null;
  // The risk tier comes from what the event involves, not a hand-picked level.
  const tier = riskTier({
    eventType: String(type ?? "other"),
    alcohol: Boolean(alcohol),
    offCampus: Boolean(offCampus),
    expectedAttendance: attendance ?? 0,
  });

  let resolvedCover = coverImageUrl ?? null;
  if (!resolvedCover && (location || address)) {
    resolvedCover = await resolveEventCoverUrl({ venue: location, address });
  }

  const details = {
    org_id: orgId,
    created_by: user.id,
    // The fast page checks a trimmed name, so it saves one too.
    title: fast && typeof title === "string" ? title.trim() : title,
    type: type || "other",
    description,
    location,
    address: address ?? null,
    starts_at: startsAt,
    ends_at: endsAt,
    rsvp_enabled: rsvpEnabled ?? true,
    rsvp_limit: rsvpLimit,
    waitlist_enabled: waitlistEnabled ?? false,
    show_guest_list: showGuestList ?? false,
    alcohol: alcohol ?? false,
    risk_level: tier === "high" ? "high" : fast ? "low" : (riskLevel ?? "low"),
    expected_attendance: attendance,
    off_campus: Boolean(offCampus),
    budget_amount: budgetAmount,
    ...(price.value !== null ? { suggested_price: price.value } : {}),
    dress_code: dresscode,
    playlist_url: playlistUrl,
    theme,
    is_private: isPrivate ?? false,
    cover_image_url: resolvedCover,
    ...(coHosts.ids.length ? { co_host_org_ids: coHosts.ids } : {}),
    status: "upcoming",
    is_point_opportunity: Boolean(isPointOpportunity),
    point_value: pointValue != null ? Number(pointValue) : null,
    point_category: pointCategory ?? null,
  };
  // A fast event keeps the page's own key as its id.
  const first: Record<string, unknown> = fast ? { ...details, id: fast.clientKey } : details;
  const inserted = await supabase.from("events").insert(first).select().single();
  let data = inserted.data;
  // True when this is the same tap again after a lost answer.
  let retried = false;

  if (inserted.error && fast && inserted.error.code === "23505") {
    // Give back the event it made, then finish any setup the first try didn't
    // get to (checklist, weekly copies, approval alerts). Each step skips what
    // is already there, so nothing is made twice.
    const { data: made } = await supabase.from("events").select("*")
      .eq("id", fast.clientKey).eq("org_id", orgId).eq("created_by", user.id).maybeSingle();
    if (!made) return NextResponse.json({ error: "That didn't save. Reload the page and try again." }, { status: 409 });
    // The same key with other details is not a repeated tap.
    if (!sameFastEvent(made, details)) {
      return NextResponse.json({ error: "This event was already saved with other details. Reload the page to see it." }, { status: 409 });
    }
    // One request at a time finishes an event's setup. Claiming it is a single
    // conditional update that also resets updated_at, so of several late
    // retries only one gets the row back. A first try that may still be running
    // counts too: the event is too fresh to claim.
    const cutoff = Date.now() - RETRY_SETUP_AFTER_MS;
    const { data: claimed, error: claimError } = await supabase.from("events")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", made.id)
      .lt("updated_at", new Date(cutoff).toISOString())
      .select()
      .maybeSingle();
    if (claimError) return dbError(claimError, { where: "events.retry", fallback: "Your event is saved, but we couldn't finish setting it up. Try again." });
    if (!claimed) {
      // 202: saved, setup may still be finishing. The page asks again after
      // retryAfterMs with the same key to finish anything left.
      const wait = new Date(String(made.updated_at ?? 0)).getTime() - cutoff;
      return NextResponse.json(
        {
          ...made, series: null, heldForApproval: Boolean(made.awaiting_risk_approval), blueprint: null, setupPending: true,
          // Not positive when another retry claimed it just now.
          retryAfterMs: wait > 0 ? Math.min(wait, RETRY_SETUP_AFTER_MS) : RETRY_SETUP_AFTER_MS,
        },
        { status: 202 },
      );
    }
    data = claimed;
    retried = true;
  } else if (inserted.error) {
    return NextResponse.json({ error: inserted.error.message }, { status: 500 });
  }

  if (!retried) {
    await supabase.from("audit_logs").insert({
      org_id: orgId,
      actor_id: user.id,
      action: "event_created",
      resource_type: "events",
      resource_id: data.id,
      metadata: { title, type, risk_level: details.risk_level },
    });
  }

  // Risk checklist, tasks, forms and budget for this kind of event.
  let blueprint: Awaited<ReturnType<typeof applyEventBlueprint>> | null = null;
  // Events held for risk approval are drafts too, and they need their plan most.
  if (data.status !== "draft" || data.awaiting_risk_approval) {
    blueprint = await applyEventBlueprint(supabase, data, {
      actorId: user.id,
      timeZone: await loadOrgTimeZone(supabase, orgId),
    });
  }

  // A weekly event: one event per week sharing series_id, each with its own
  // RSVPs and plan. The first one is already saved; say if any of the rest fail.
  let series: { weeks: number; created: number; failed: number } | null = null;
  if (weeks > 1 && startsAt) {
    const timeZone = await loadOrgTimeZone(supabase, orgId);
    const times = weeklyOccurrences(String(startsAt), endsAt ? String(endsAt) : null, weeks, timeZone).slice(1);
    const { error: linkError } = await supabase.from("events").update({ series_id: data.id }).eq("id", data.id);
    // On a retry, the weeks the first try already made are kept, not made
    // again. When they can't be read, none are added.
    const before = retried && !linkError
      ? await supabase.from("events").select("*").eq("series_id", data.id).neq("id", data.id)
      : { data: [], error: null };
    const stop = linkError ?? before.error;
    const already = (stop ? [] : before.data ?? []) as Array<Record<string, unknown>>;
    const madeAt = new Set(already.map((e) => new Date(String(e.starts_at)).getTime()));
    const missing = times.filter((t) => !madeAt.has(new Date(t.starts_at).getTime()));
    const { data: added, error: copyError } = stop
      ? { data: null, error: stop }
      : missing.length
        ? await supabase.from("events")
          .insert(missing.map((t) => ({ ...details, starts_at: t.starts_at, ends_at: t.ends_at, series_id: data.id })))
          .select()
        : { data: [], error: null };
    if (copyError) console.error("[events] weekly repeats not created", copyError.code, copyError.message);
    const copies = [...already, ...(added ?? [])];
    for (const copy of copies) {
      if (copy.status !== "draft" || copy.awaiting_risk_approval) {
        await applyEventBlueprint(supabase, copy as Parameters<typeof applyEventBlueprint>[1], { actorId: user.id, timeZone });
      }
    }
    series = { weeks, created: Math.min(weeks, 1 + copies.length), failed: Math.max(0, times.length - copies.length) };
  }

  const approval = fast && data.awaiting_risk_approval
    ? await sendForApproval(await createServiceClient(), data, user.id)
    : undefined;

  return NextResponse.json(
    {
      ...data,
      series,
      approval,
      heldForApproval: Boolean(data.awaiting_risk_approval),
      blueprint: blueprint ? { tier: blueprint.blueprint.tier, created: blueprint.created, errors: blueprint.errors } : null,
    },
    { status: retried ? 200 : 201 },
  );
}
