import { notFound } from "next/navigation";
import { LocalTime } from "@/components/ui";
import Link from "next/link";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { GuestReplyForm } from "@/components/events/guest-reply-form";
import { GuestOnlyEvent } from "@/components/events/guest-only-event";
import { fastEventsOn } from "@/app/api/events/fast-event";
import { guestRepliesShown, type GuestView } from "@/lib/event-guest-reply";
import { DEFAULT_TIME_ZONE } from "@/lib/datetime";
import { publicEventCoverUrl } from "@/lib/event-cover";
import { Badge } from "@/components/ui";
import {
  Calendar, ExternalLink, MapPin, Music, Share2, Users,
} from "lucide-react";

// Public event page — no auth required
export default async function PublicEventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();

  // Display columns only, through a single-event function. The events table
  // itself is readable by chapter members only.
  let { data: event, error } = await supabase.rpc("get_public_event", { p_event_id: id });

  // Until migration 063 is applied to this database the function does not
  // exist yet; fall back to the previous direct read so the page keeps working.
  let legacyGoingCount: number | null = null;
  if (error && (error.code === "PGRST202" || error.code === "42883")) {
    const legacy = await supabase
      .from("events")
      .select("*, organizations(name, logo_url, primary_color)")
      .eq("id", id)
      .eq("is_private", false)
      .single();
    event = legacy.data;
    error = legacy.error;
    const { data: rsvps } = await supabase.from("event_rsvps").select("status").eq("event_id", id);
    legacyGoingCount = (rsvps ?? []).filter((r: { status: string }) => r.status === "going").length;
  }

  // Guest replies by link (`fast_events`), decided here so the page is plain
  // when they're off. An invite-only event that takes them shows only what a
  // guest may see (no place, no address); anything else not public is a 404.
  const guests = await guestRepliesFor(id);
  if (error || !event) {
    if (!guests) notFound();
    return <GuestOnlyEvent eventId={id} head={guests.view} timeZone={guests.timeZone} />;
  }

  const evt = event as Record<string, unknown>;
  const org = evt.organizations as Record<string, unknown>;
  const goingCount = legacyGoingCount ?? Number(evt.going_count ?? 0);
  const isPast = new Date(String(evt.starts_at)) < new Date();
  const coverUrl = await publicCover(id, evt.cover_image_url as string | null | undefined);

  return (
    <div className="min-h-screen bg-background">
      {/* Hero */}
      <div
        className="relative h-64 sm:h-80 bg-gradient-to-br from-greek-600 to-greek-800"
        style={coverUrl ? { backgroundImage: `url(${JSON.stringify(coverUrl)})`, backgroundSize: "cover", backgroundPosition: "center" } : {}}
      >
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />

        <div className="absolute top-4 left-4 right-4 flex justify-between items-start">
          {org && (
            <div className="flex items-center gap-2 bg-black/40 backdrop-blur-sm rounded-full px-3 py-1.5">
              {org.logo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={String(org.logo_url)} alt="" className="w-5 h-5 rounded-full object-cover" />
              ) : (
                <div className="w-5 h-5 rounded-full bg-white/20" />
              )}
              <span className="text-white text-xs font-medium">{String(org.name)}</span>
            </div>
          )}
          <div className="flex gap-2">
            <button aria-label="Share event" className="w-9 h-9 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center text-white hover:bg-white/30">
              <Share2 size={15} />
            </button>
          </div>
        </div>

        <div className="absolute bottom-0 left-0 right-0 p-5">
          <div className="flex items-center gap-2 mb-2">
            <Badge label={String(evt.type).replace(/_/g, " ")} color="blue" className="bg-white/20 text-white border-transparent" />
            {Boolean(evt.theme) && <Badge label={String(evt.theme)} color="purple" className="bg-white/20 text-white border-transparent" />}
            {Boolean(evt.alcohol) && <Badge label="21+" color="orange" className="bg-white/20 text-white border-transparent" />}
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white leading-tight">{String(evt.title)}</h1>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-4 py-6 space-y-5">
        {/* RSVP CTA: members sign in; guests use the form below when it's on */}
        {Boolean(evt.rsvp_enabled) && !isPast && !guests?.view.open && (
          <Link href={`/events/${id}`}>
            <button
              className="w-full py-3.5 rounded-xl font-semibold text-white text-base transition-all hover:opacity-90 active:scale-95"
              style={{ background: String(org?.primary_color ?? "#059669") }}
            >
              RSVP now
            </button>
          </Link>
        )}

        {/* Event details */}
        <div className="space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-surface-1 border border-border flex items-center justify-center flex-shrink-0">
              <Calendar size={16} className="text-muted-foreground" />
            </div>
            <div>
              <p className="text-sm font-medium text-foreground"><LocalTime iso={String(evt.starts_at)} /></p>
              {Boolean(evt.ends_at) && <p className="text-xs text-muted-foreground">Until <LocalTime iso={String(evt.ends_at)} /></p>}
            </div>
          </div>

          {Boolean(evt.location) && (
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-surface-1 border border-border flex items-center justify-center flex-shrink-0">
                <MapPin size={16} className="text-muted-foreground" />
              </div>
              <div>
                <p className="text-sm font-medium text-foreground">{String(evt.location)}</p>
                {Boolean(evt.address) && <p className="text-xs text-muted-foreground">{String(evt.address)}</p>}
              </div>
            </div>
          )}

          {Boolean(evt.dress_code) && (
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-surface-1 border border-border flex items-center justify-center flex-shrink-0 text-base">👔</div>
              <div>
                <p className="text-xs text-muted-foreground">Dress code</p>
                <p className="text-sm font-medium text-foreground">{String(evt.dress_code)}</p>
              </div>
            </div>
          )}

          {Boolean(evt.playlist_url) && (
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-surface-1 border border-border flex items-center justify-center flex-shrink-0">
                <Music size={16} className="text-muted-foreground" />
              </div>
              <a href={String(evt.playlist_url)} target="_blank" rel="noopener noreferrer" className="text-sm text-greek-600 hover:underline flex items-center gap-1">
                Event playlist <ExternalLink size={12} />
              </a>
            </div>
          )}
        </div>

        {/* Attendees */}
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Users size={15} />
          <span>{goingCount} {goingCount === 1 ? "person" : "people"} going</span>
        </div>

        {/* Reply by link, no account (only when the event allows it) */}
        {!isPast && guests && <GuestReplyForm eventId={id} timeZone={guests.timeZone} />}

        {/* Description */}
        {Boolean(evt.description) && (
          <div>
            <p className="text-sm font-semibold text-foreground mb-1">About this event</p>
            <p className="text-sm text-muted-foreground whitespace-pre-wrap leading-relaxed">{String(evt.description)}</p>
          </div>
        )}

        {/* Share */}
        <div className="pt-4 border-t border-border">
          <p className="text-xs text-muted-foreground text-center">
            Hosted by <strong>{String(org?.name ?? "")}</strong> via TouseOS
          </p>
        </div>
      </div>
    </div>
  );
}

/** The guest view and the chapter's time zone, when this event takes replies by link. */
async function guestRepliesFor(eventId: string): Promise<{ view: GuestView; timeZone: string } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return null;
  try {
    const service = await createServiceClient();
    let orgId: string | null = null;
    const view = await guestRepliesShown(service, eventId, async (org) => { orgId = org; return fastEventsOn(service, org); });
    if (!view || !orgId) return null;
    const { data } = await service.from("organizations").select("timezone").eq("id", orgId).maybeSingle();
    return { view, timeZone: (data?.timezone as string | null) || DEFAULT_TIME_ZONE };
  } catch (cause) {
    console.error("[p] guest replies not loaded", cause);
    return null;
  }
}

/**
 * Uploaded covers are in a private bucket, so this page signs the one cover it
 * shows, for this public event's own chapter only. Outside images are shown as
 * saved. Without the server key the page simply shows no photo.
 */
async function publicCover(eventId: string, stored: string | null | undefined): Promise<string | null> {
  if (!stored) return null;
  try {
    const service = await createServiceClient();
    const { data } = await service
      .from("events")
      .select("org_id")
      .eq("id", eventId)
      .eq("is_private", false)
      .not("status", "in", "(draft,cancelled)")
      .maybeSingle();
    if (!data?.org_id) return null;
    return await publicEventCoverUrl(service, stored, String(data.org_id));
  } catch {
    return null;
  }
}
