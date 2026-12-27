import { suggestedPriceText } from "@/lib/event-price";
import { formatDate } from "@/lib/utils";
import { notFound, redirect } from "next/navigation";
import { ActivityTimeline } from "@/components/activity/activity-timeline";
import { EventHub } from "@/components/events/event-hub";
import { EventPageTabs } from "@/components/events/event-page-tabs";
import { EventGuestReplies } from "@/components/events/event-guest-replies";
import Link from "next/link";
import { coHostsOf } from "@/lib/event-cohosts";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { loadActiveMembershipServer } from "@/lib/active-org-membership-server";
import { AvatarStack, Badge, ProgressBar } from "@/components/ui";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { EventHeroActions } from "@/components/events/event-hero-actions";
import { EventDetailLocationSection } from "@/components/events/event-detail-location-section";
import { eventCoverSrc } from "@/lib/event-cover";
import { eventEndsAt, isHelperAccessOpen } from "@/lib/event-time";
import EventRsvpButton from "./rsvp-button";
import { EventDetailActions } from "@/components/events/event-detail-actions";
import { EventPollsPanel } from "@/components/events/event-polls-panel";
import { EventSurveyCard } from "@/components/events/event-survey-card";
import { EventQrCard } from "@/components/events/event-qr-card";
import { EventAddToCalendar } from "@/components/events/event-add-to-calendar";
import { EventAnnouncementsPanel } from "@/components/events/event-announcements-panel";
import { MyGuests } from "@/components/party/my-guests";
import { RideCard } from "@/components/rides/ride-card";
import { EventCommentsPanel } from "@/components/events/event-comments-panel";
import { EventMediaGallery } from "@/components/events/event-media-gallery";
import { EventRotatingTicket } from "@/components/events/event-rotating-ticket";
import { EventChapterQrCard } from "@/components/events/event-chapter-qr-card";
import { EventStaffAccessPanel } from "@/components/events/event-staff-access-panel";

export const dynamic = "force-dynamic";

export default async function EventDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/onboarding");

  const [eventRes, rsvpRes, albumRes] = await Promise.all([
    supabase.from("events").select("*").eq("id", id).single(),
    supabase.from("event_rsvps").select("id, status, member_id, guest_name, checked_in").eq("event_id", id),
    supabase.from("photo_albums").select("id").eq("event_id", id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);

  if (eventRes.error || !eventRes.data) notFound();

  const membership = await loadActiveMembershipServer(user.id);
  if (!membership) redirect("/onboarding");

  const event = eventRes.data as Record<string, unknown>;
  if (String(event.org_id) !== membership.orgId) notFound();
  const rsvps = rsvpRes.data ?? [];
  // Other chapters' names, by the ids saved on this event. Names only.
  const coHostIds = Array.isArray(event.co_host_org_ids) ? event.co_host_org_ids : [];
  const coHosts = coHostIds.length ? (await coHostsOf(await createServiceClient(), coHostIds)) ?? [] : [];

  const goingCount = rsvps.filter((r: Record<string, unknown>) => r.status === "going").length;
  const notGoingCount = rsvps.filter((r: Record<string, unknown>) => r.status === "not_going").length;
  const maybeCount = rsvps.filter((r: Record<string, unknown>) => r.status === "maybe").length;
  const checkedInCount = rsvps.filter((r: Record<string, unknown>) => r.checked_in).length;
  const capacity = event.rsvp_limit as number | null;
  const fillPct = capacity ? Math.min(100, Math.round((goingCount / capacity) * 100)) : null;

  const isPast = new Date(String(event.starts_at)) < new Date();
  const isUpcoming = !isPast;
  const times = { starts_at: String(event.starts_at), ends_at: event.ends_at ? String(event.ends_at) : null };
  // People arrive after the start too, so door codes stay until the end.
  const isOver = eventEndsAt(times) <= new Date();
  // Checked in the database: the person's role and every seat they hold.
  const { data: mayEdit } = await supabase.rpc("has_permission", {
    p_org_id: membership.orgId,
    p_permission: "manage_events",
  });
  const canEditEvent = mayEdit === true;
  // Behind party_door. A switch that can't be read counts as off.
  const { data: partyOn } = await supabase.rpc("party_door_on", { p_org_id: membership.orgId });
  const partyDoor = partyOn === true;
  const { data: mayKeep } = partyDoor ? await supabase.rpc("has_permission", { p_org_id: membership.orgId, p_permission: "manage_guest_lists" }) : { data: false };
  const runsParty = partyDoor && (canEditEvent || mayKeep === true);
  const canNameEventStaff = membership.role === "owner" || membership.role === "president";

  const start = new Date(String(event.starts_at));
  const end = event.ends_at ? new Date(String(event.ends_at)) : null;
  const timeZone = membership.orgTimeZone;
  const dayLine = formatDate(start, "EEEE, MMMM d", timeZone);
  const timeOf = (d: Date) => formatDate(d, "h:mm a", timeZone);
  const timeLine = end ? `${timeOf(start)} to ${timeOf(end)}` : timeOf(start);
  const goingPeople = rsvps
    .filter((r: Record<string, unknown>) => r.status === "going" && r.guest_name)
    .map((r: Record<string, unknown>) => ({ name: String(r.guest_name) }));
  const label = "m-0 text-xs font-medium text-muted";
  const kv = "flex min-h-11 items-start justify-between gap-4 border-b border-border py-2.5 text-sm";

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-8">
      <div>
        <div className="mb-4 flex items-center justify-between gap-2">
          <Link href="/events" className="inline-flex min-h-11 items-center gap-1 text-[13px] font-medium text-muted no-underline hover:text-foreground">
            <ChevronLeft size={16} aria-hidden />
            Events
          </Link>
          <EventHeroActions eventId={id} eventTitle={String(event.title)} />
        </div>

        {Boolean(event.cover_image_url) && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={eventCoverSrc(event.cover_image_url as string | null) ?? ""} alt="" className="mb-5 aspect-[2/1] w-full rounded-lg object-cover" />
        )}

        <p className="m-0 text-[13px] text-muted">
          {dayLine} · {timeLine}
        </p>
        <h1 className="m-0 mt-1 text-[26px] font-semibold leading-8 tracking-tight text-foreground">{String(event.title)}</h1>
        {(event.status === "draft" || (event.risk_level === "high" && !event.risk_approved) || Boolean(event.alcohol) || Boolean(event.theme) || Boolean(event.is_point_opportunity)) && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {event.status === "draft" && <Badge label="Draft" color="yellow" />}
            {event.risk_level === "high" && !event.risk_approved && <Badge label="Needs approval" color="red" />}
            {Boolean(event.alcohol) && <Badge label="21+" color="orange" />}
            {Boolean(event.theme) && <Badge label={String(event.theme)} color="gray" />}
            {Boolean(event.is_point_opportunity) && <Badge label="Earns points" color="green" />}
          </div>
        )}
        {Boolean(event.description) && (
          <p className="m-0 mt-3 whitespace-pre-wrap text-sm leading-relaxed text-muted">{String(event.description)}</p>
        )}

        {Boolean(event.rsvp_enabled) && isUpcoming && (
          <div className="mt-5">
            <EventRsvpButton eventId={id} orgId={String(event.org_id)} />
          </div>
        )}
        {isUpcoming && (
          <div className="mt-3">
            <EventAddToCalendar
              eventId={id}
              title={String(event.title)}
              description={event.description ? String(event.description) : null}
              location={event.location ? String(event.location) : null}
              address={event.address ? String(event.address) : null}
              startsAt={String(event.starts_at)}
              endsAt={event.ends_at ? String(event.ends_at) : null}
            />
          </div>
        )}
        {isPast && (
          <div className="mt-5">
            <EventDetailActions
              orgId={String(event.org_id)}
              eventId={id}
              eventTitle={String(event.title)}
              isPast={isPast}
              albumId={albumRes.data?.id ?? null}
            />
          </div>
        )}
      </div>

      <EventPageTabs
        rsvpCount={isPast ? checkedInCount : goingCount}
        overview={
          <>
          <section aria-label="Details">
            <h2 className={`${label} border-b border-border pb-2`}>Details</h2>
            <div className={kv}>
              <span className="text-muted">When</span>
              <span className="text-right text-foreground">
                {dayLine}
                <span className="block text-xs text-muted">{timeLine}</span>
              </span>
            </div>
            {coHosts.length > 0 && (
              <div className={kv}>
                <span className="text-muted">With</span>
                <span className="text-right text-foreground">{coHosts.map((c) => c.name).join(", ")}</span>
              </div>
            )}
            {Boolean(event.dress_code) && (
              <div className={kv}>
                <span className="text-muted">Dress</span>
                <span className="text-right text-foreground">{String(event.dress_code)}</span>
              </div>
            )}
            {event.suggested_price != null && (
              <div className={kv}>
                <span className="text-muted">Suggested price</span>
                <span className="text-right text-foreground">{suggestedPriceText(Number(event.suggested_price))}</span>
              </div>
            )}
            {Boolean(event.playlist_url) && (
              <div className={kv}>
                <span className="text-muted">Playlist</span>
                <a href={String(event.playlist_url)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 font-medium text-foreground underline underline-offset-4">
                  Open playlist
                  <ExternalLink size={12} aria-hidden />
                </a>
              </div>
            )}
            <div className="pt-4">
              <EventDetailLocationSection orgId={String(event.org_id)} event={event} canEdit={canEditEvent} />
            </div>
          </section>
          {runsParty && (
            <Link href={`/events/${id}/party`} className="flex min-h-14 items-center justify-between gap-3 border-y border-border text-sm font-medium text-foreground no-underline">
              {isOver ? "How the night went" : "Party door: ready, inside now and staff"}<ChevronRight size={16} aria-hidden />
            </Link>
          )}
          {!isOver && partyDoor && <MyGuests eventId={id} eventTitle={String(event.title)} />}
          {!isOver && <RideCard eventId={id} />}
          {isPast && <EventSurveyCard eventId={id} />}
          <EventPollsPanel eventId={id} orgId={membership.orgId} canManage={canEditEvent} />
          <EventAnnouncementsPanel eventId={id} orgId={membership.orgId} />
          <EventCommentsPanel eventId={id} />
          {!isOver && <EventRotatingTicket eventId={id} />}
          {canEditEvent && !isOver && <EventChapterQrCard eventId={id} />}
          {canNameEventStaff && isHelperAccessOpen(times) && <EventStaffAccessPanel eventId={id} />}
          <EventQrCard eventId={id} eventTitle={String(event.title)} />
          {canEditEvent && <ActivityTimeline orgId={membership.orgId} entityType="event" entityId={id} title="Event history" />}
          </>
        }
        plan={<EventHub eventId={id} />}
        rsvps={
        <section aria-label="Who is coming">
          <div className="flex items-center justify-between gap-3 border-b border-border pb-2">
            <h2 className={label}>
              {isPast ? "Attendance" : "Going"} <span className="ml-1 font-mono text-[11px] text-tertiary">{isPast ? checkedInCount : goingCount}</span>
            </h2>
            <p className="m-0 text-xs text-muted">
              {isPast
                ? `${goingCount} said going`
                : `${maybeCount} maybe · ${notGoingCount} can't go`}
            </p>
          </div>
          {Boolean(event.show_guest_list) && goingPeople.length > 0 ? (
            <div className="flex items-center gap-3 border-b border-border py-3">
              <AvatarStack people={goingPeople} max={8} size="sm" />
              <span className="min-w-0 truncate text-[13px] text-muted">
                {goingPeople.slice(0, 2).map((g) => g.name.split(" ")[0]).join(", ")}
                {goingCount > 2 ? ` and ${goingCount - 2} more` : ""}
              </span>
            </div>
          ) : goingCount === 0 && !isPast ? (
            <p className="m-0 border-b border-border py-3 text-sm text-muted">Nobody has answered yet.</p>
          ) : null}
          {fillPct !== null && (
            <div className="pt-3">
              <ProgressBar ariaLabel="Spots taken" value={fillPct} />
              <p className="m-0 mt-1.5 text-xs text-muted">
                {goingCount} of {capacity} spots taken
              </p>
            </div>
          )}
          {isPast && goingCount > 0 && (
            <div className="pt-3">
              <ProgressBar ariaLabel="Checked in" value={Math.round((checkedInCount / goingCount) * 100)} />
              <p className="m-0 mt-1.5 text-xs text-muted">
                {checkedInCount} of {goingCount} who said going checked in
              </p>
            </div>
          )}
          {canEditEvent && !isPast && <EventGuestReplies eventId={id} inviteOnly={Boolean(event.is_private)} />}
        </section>
        }
        photos={<EventMediaGallery eventId={id} orgId={membership.orgId} eventTitle={String(event.title)} />}
      />
    </div>
  );
}
