import Link from "next/link";
import { CalendarDays, ChevronRight, MapPin, MessageCircle, Newspaper } from "lucide-react";
import { AvatarStack, Badge, Button, EmptyState, LocalTime, Section } from "@/components/ui";
import { NmeProgressBanner } from "@/components/nme/nme-progress-banner";
import { AnnouncementRows, type OverviewAnnouncement, type OverviewEvent } from "@/components/dashboard/officer-overview";
import { formatCurrency } from "@/lib/utils";
import type { MemberBalance, NextEventDetail } from "@/lib/member-home";
import type { MemberProfile, Task } from "@/types";

interface MemberHomeProps {
  profile: MemberProfile | null;
  balance: MemberBalance;
  nextEvent: NextEventDetail | null;
  laterEvents: OverviewEvent[];
  myTasks: Task[];
  announcements: OverviewAnnouncement[];
  photos: Array<{ id: string; url: string; caption?: string | null }>;
}

const quietLink = "text-xs font-medium text-muted no-underline hover:text-foreground";
const card = "rounded-lg bg-bg-raised";
const todoRow = "flex min-h-12 items-center gap-3 border-b border-border py-2 text-sm no-underline";

function OweCard({ balance }: { balance: MemberBalance }) {
  if (balance.owed <= 0) {
    return (
      <div className={`${card} flex items-center gap-3 px-5 py-4`}>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-foreground">You are paid up</span>
          <span className="block text-xs text-muted">Nothing due right now.</span>
        </span>
        <Badge label="Paid" color="green" />
      </div>
    );
  }
  return (
    <div className={`${card} flex flex-wrap items-end gap-x-4 gap-y-3 px-5 py-5`}>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-medium text-muted">You owe</span>
        <span className="block text-[40px] font-bold leading-none tracking-tight tabular-nums text-foreground">{formatCurrency(balance.owed)}</span>
        <span className={`mt-1.5 block text-xs ${balance.overdue ? "font-medium text-error" : "text-muted"}`}>
          {balance.overdue ? "Overdue" : balance.nextDue ? <>Due <LocalTime iso={balance.nextDue} style="day" /></> : "No due date set"}
        </span>
      </span>
      <Button asChild variant="accent" size="lg">
        <Link href="/payments">Pay now</Link>
      </Button>
    </div>
  );
}

function EventCard({ event }: { event: NextEventDetail }) {
  const answered = event.myStatus === "going" ? "You're going" : event.myStatus === "maybe" ? "You said maybe" : event.myStatus === "not_going" ? "You can't go" : null;
  return (
    <Link href={`/events/${event.id}`} className={`${card} block overflow-hidden no-underline transition-opacity duration-fast hover:opacity-95`}>
      <div
        className="relative flex h-40 items-end bg-cover bg-center p-5"
        style={{
          backgroundImage: event.cover
            ? `linear-gradient(to top, rgba(0,0,0,0.65), rgba(0,0,0,0) 60%), url("${event.cover}")`
            : "radial-gradient(120% 90% at 100% 0%, color-mix(in srgb, var(--color-org-primary) 55%, #f2c14e) 0%, var(--color-org-primary) 55%, color-mix(in srgb, var(--color-org-primary) 35%, #000) 100%)",
        }}
      >
        <span className="text-[26px] font-bold leading-tight tracking-tight text-white">{event.title}</span>
      </div>
      <div className="flex flex-col gap-2 px-5 py-4">
        <span className="flex items-center gap-2 text-[13px] text-foreground">
          <CalendarDays size={15} aria-hidden className="shrink-0 text-muted" />
          <LocalTime iso={event.starts_at} />
        </span>
        {event.location ? (
          <span className="flex items-center gap-2 text-[13px] text-foreground">
            <MapPin size={15} aria-hidden className="shrink-0 text-muted" />
            <span className="truncate">{event.location}</span>
          </span>
        ) : null}
        <span className="mt-1 flex items-center gap-2.5">
          {event.going.length > 0 ? <AvatarStack people={event.going} max={5} size="sm" /> : null}
          <span className="min-w-0 flex-1 text-xs text-muted">{event.goingCount > 0 ? `${event.goingCount} going` : "Be the first to answer"}</span>
          <span className="inline-flex h-9 items-center rounded-full bg-ink px-4 text-[13px] font-semibold text-ink-foreground">{answered ?? "RSVP"}</span>
        </span>
      </div>
    </Link>
  );
}

/** A member's first screen: what they owe, what's next, and what the chapter is saying. */
export function MemberHome({ profile, balance, nextEvent, laterEvents, myTasks, announcements, photos }: MemberHomeProps) {
  const formsLeft = profile && profile.forms_required > 0 ? Math.max(0, profile.forms_required - profile.forms_completed) : 0;
  const hasTodo = formsLeft > 0 || myTasks.length > 0;

  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-6">
      {profile?.org_id && <NmeProgressBanner orgId={profile.org_id} />}

      {profile ? (
        <OweCard balance={balance} />
      ) : (
        <EmptyState
          title="Your profile is not linked to the roster yet"
          description="Finish your profile so officers can reach you."
          action={
            <Link href="/profile" className="text-[13px] font-medium text-foreground underline underline-offset-4">
              Open profile
            </Link>
          }
        />
      )}

      {nextEvent ? <EventCard event={nextEvent} /> : null}

      <div className="grid grid-cols-2 gap-3">
        <Link href="/chats" className={`${card} flex items-center gap-3 px-4 py-3.5 text-sm font-semibold text-foreground no-underline transition-colors duration-fast hover:bg-bg-subtle`}>
          <MessageCircle size={18} aria-hidden className="text-muted" /> Chats
        </Link>
        <Link href="/feed" className={`${card} flex items-center gap-3 px-4 py-3.5 text-sm font-semibold text-foreground no-underline transition-colors duration-fast hover:bg-bg-subtle`}>
          <Newspaper size={18} aria-hidden className="text-muted" /> Feed
        </Link>
      </div>

      {hasTodo ? (
        <Section title="To do">
          <ul className="m-0 list-none p-0">
            {formsLeft > 0 ? (
              <li>
                <Link href="/forms" className={`${todoRow} transition-colors duration-fast hover:bg-bg-subtle`}>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-foreground">Finish your forms</span>
                    <span className="block text-xs text-muted">{formsLeft} left</span>
                  </span>
                  <ChevronRight size={14} aria-hidden className="shrink-0 text-tertiary" />
                </Link>
              </li>
            ) : null}
            {myTasks.map((t) => {
              const overdue = Boolean(t.due_date && new Date(t.due_date) < new Date());
              return (
                <li key={t.id}>
                  <Link href="/tasks" className={`${todoRow} transition-colors duration-fast hover:bg-bg-subtle`}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-foreground">{t.title}</span>
                      {t.due_date ? (
                        <span className={`block text-xs ${overdue ? "text-error" : "text-muted"}`}>{overdue ? "Overdue" : <>Due <LocalTime iso={t.due_date} style="day" /></>}</span>
                      ) : null}
                    </span>
                    <ChevronRight size={14} aria-hidden className="shrink-0 text-tertiary" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </Section>
      ) : null}

      <Section title="Coming up" action={<Link href="/events" className={quietLink}>All events</Link>}>
        {!nextEvent && laterEvents.length === 0 ? (
          <EmptyState title="Nothing on the calendar yet" />
        ) : laterEvents.length === 0 ? (
          <EmptyState title="Nothing else planned yet" />
        ) : (
          <ul className="m-0 list-none p-0">
            {laterEvents.map((e) => (
              <li key={e.id}>
                <Link href={`/events/${e.id}`} className={`${todoRow} transition-colors duration-fast hover:bg-bg-subtle`}>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">{e.title}</span>
                    <span className="block truncate text-xs text-muted">
                      <LocalTime iso={e.starts_at} />
                      {e.location ? ` · ${e.location}` : ""}
                    </span>
                  </span>
                  <ChevronRight size={14} aria-hidden className="shrink-0 text-tertiary" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Announcements">
        {announcements.length === 0 ? <EmptyState title="No announcements yet" /> : <AnnouncementRows items={announcements.slice(0, 4)} />}
      </Section>

      {photos.length > 0 ? (
        <Section title="Latest photos" action={<Link href="/feed" className={quietLink}>Open feed</Link>}>
          <div className="grid grid-cols-4 gap-2 pt-2">
            {photos.slice(0, 4).map((p) => (
              <Link key={p.id} href="/feed" className="block aspect-square overflow-hidden rounded-control bg-bg-subtle">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={p.caption ?? "Chapter photo"} className="h-full w-full object-cover" />
              </Link>
            ))}
          </div>
        </Section>
      ) : null}
    </div>
  );
}
