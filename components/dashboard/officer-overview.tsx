import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Avatar, Badge, EmptyState, ProgressBar, Section } from "@/components/ui";
import { formatCurrency } from "@/lib/utils";

export interface OverviewOwer {
  id: string;
  name: string;
  src?: string | null;
  owed: number;
  overdue: boolean;
}

export interface OverviewEvent {
  id: string;
  title: string;
  starts_at: string;
  location?: string | null;
}

export interface OverviewAnnouncement {
  id: string;
  title: string;
  body?: string | null;
  author_name?: string | null;
}

const rowLink = "flex min-h-11 items-center gap-3 border-b border-border py-2 text-sm no-underline transition-colors duration-fast hover:bg-bg-subtle";
const quietLink = "ds-tap text-xs font-medium text-muted no-underline hover:text-foreground";

function dateParts(iso: string, timeZone?: string) {
  const d = new Date(iso);
  return {
    day: d.toLocaleDateString("en-US", { weekday: "short", timeZone }),
    num: d.toLocaleDateString("en-US", { day: "numeric", timeZone }),
    time: d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone }),
    long: d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone }),
  };
}

export function EventRows({ events, timeZone }: { events: OverviewEvent[]; timeZone?: string }) {
  return (
    <ul className="m-0 list-none p-0">
      {events.map((e) => {
        const d = dateParts(e.starts_at, timeZone);
        return (
          <li key={e.id}>
            <Link href={`/events/${e.id}`} className={rowLink}>
              <span className="w-9 shrink-0 text-center text-[11px] text-muted">
                {d.day}
                <b className="block text-[15px] font-semibold normal-case tracking-normal text-foreground">{d.num}</b>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-foreground">{e.title}</span>
                <span className="block truncate text-xs text-muted">{[d.time, e.location].filter(Boolean).join(" · ")}</span>
              </span>
              <ChevronRight size={14} aria-hidden className="shrink-0 text-tertiary" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function AnnouncementRows({ items }: { items: OverviewAnnouncement[] }) {
  return (
    <ul className="m-0 list-none p-0">
      {items.map((a) => (
        <li key={a.id} className="flex items-start gap-2.5 border-b border-border py-2.5">
          {a.author_name ? <Avatar name={a.author_name} size="xs" className="mt-0.5" /> : null}
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium text-foreground">{a.title}</span>
            {a.body ? <span className="line-clamp-2 block text-xs text-muted">{a.body}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

interface OfficerOverviewProps {
  /**
   * False when this officer cannot read every charge in the chapter. The dues
   * totals would then count only part of the chapter, so they are not shown.
   */
  showDues?: boolean;
  collected: number;
  expected: number;
  outstanding: number;
  owers: OverviewOwer[];
  overdueCount: number;
  events: OverviewEvent[];
  announcements: OverviewAnnouncement[];
  health: number | null;
  /** The reader's time zone; times fall back to the server's when unknown. */
  timeZone?: string;
}

/** The officer's first screen: three figures, who owes, what's coming. */
export function OfficerOverview({ showDues = true, collected, expected, outstanding, owers, overdueCount, events, announcements, health, timeZone }: OfficerOverviewProps) {
  const next = events[0];
  const nextDate = next ? dateParts(next.starts_at, timeZone) : null;
  const shown = owers.slice(0, 8);

  return (
    <div className="flex flex-col gap-8">
      <div className="grid grid-cols-2 gap-y-5 border-b border-border pb-5 lg:grid-cols-4 lg:divide-x lg:divide-border">
        {!showDues ? (
          <div className="col-span-2 min-w-0 pr-5">
            <p className="text-xs font-medium text-muted">Dues</p>
            <p className="mt-1 text-sm text-muted">Chapter dues totals show for the treasurer and other finance officers.</p>
          </div>
        ) : (
        <>
        <div className="min-w-0 pr-5">
          <p className="text-xs font-medium text-muted">Collected</p>
          <p className="mt-1 text-[26px] font-semibold leading-8 tracking-tight tabular-nums text-foreground">{formatCurrency(collected)}</p>
          {expected > 0 ? (
            <>
              <ProgressBar value={collected} max={expected} ariaLabel="Dues collected" className="mt-2 max-w-[200px]" />
              <p className="mt-1.5 text-xs text-muted">
                {Math.round((collected / expected) * 100)}% of {formatCurrency(expected)}
              </p>
            </>
          ) : (
            <p className="mt-1 text-xs text-muted">No charges yet</p>
          )}
        </div>
        <div className="min-w-0 lg:px-5">
          <p className="text-xs font-medium text-muted">Outstanding</p>
          <p className="mt-1 text-[26px] font-semibold leading-8 tracking-tight tabular-nums text-foreground">{formatCurrency(outstanding)}</p>
          <p className="mt-1 text-xs text-muted">
            {owers.length === 0 ? "Everyone is paid up" : `${owers.length} ${owers.length === 1 ? "member" : "members"}${overdueCount > 0 ? ` · ${overdueCount} overdue` : ""}`}
          </p>
        </div>
        </>
        )}
        <div className="min-w-0 pr-5 lg:px-5">
          <p className="text-xs font-medium text-muted">Next event</p>
          {next && nextDate ? (
            <Link href={`/events/${next.id}`} className="block no-underline">
              <p className="mt-1 truncate text-xl font-semibold leading-8 tracking-tight text-foreground">{next.title}</p>
              <p className="mt-1 text-xs text-muted">
                {nextDate.long} · {nextDate.time}
              </p>
            </Link>
          ) : (
            <>
              <p className="mt-1 text-xl font-semibold leading-8 tracking-tight text-tertiary">None planned</p>
              <Link href="/events/new" className={`${quietLink} mt-1 inline-block underline underline-offset-4`}>
                Create an event
              </Link>
            </>
          )}
        </div>
        <div className="min-w-0 lg:pl-5">
          <p className="text-xs font-medium text-muted">Chapter health</p>
          <p className="mt-1 text-[26px] font-semibold leading-8 tracking-tight tabular-nums text-foreground">{health ?? "—"}</p>
          <Link href="/health" className={`${quietLink} mt-1 inline-block underline underline-offset-4`}>
            {health === null ? "Needs dues or events to score" : "See what drives it"}
          </Link>
        </div>
      </div>

      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[1.3fr_1fr]">
        {showDues && (
        <Section
          title="Still owes"
          count={owers.length}
          action={
            <Link href="/payments" className={quietLink}>
              All dues
            </Link>
          }
        >
          {owers.length === 0 ? (
            <EmptyState title="Nobody owes anything" description="New charges show up here until they are paid." />
          ) : (
            <ul className="m-0 list-none p-0">
              {shown.map((m) => (
                <li key={m.id}>
                  <Link href={`/payments?member=${encodeURIComponent(m.id)}`} className={rowLink}>
                    <Avatar name={m.name} src={m.src} size="xs" />
                    <span className="min-w-0 flex-1 truncate text-foreground">{m.name}</span>
                    <Badge label={m.overdue ? "Overdue" : "Due"} color={m.overdue ? "red" : "yellow"} />
                    <span className="w-20 shrink-0 text-right font-mono text-[13px] tabular-nums text-foreground">{formatCurrency(m.owed)}</span>
                    <ChevronRight size={14} aria-hidden className="shrink-0 text-tertiary" />
                  </Link>
                </li>
              ))}
              {owers.length > shown.length && (
                <li>
                  <Link href="/payments" className={`${rowLink} text-muted`}>
                    <span className="flex-1">{owers.length - shown.length} more</span>
                    <ChevronRight size={14} aria-hidden className="shrink-0 text-tertiary" />
                  </Link>
                </li>
              )}
            </ul>
          )}
        </Section>
        )}

        <div className="flex min-w-0 flex-col gap-8">
          <Section
            title="Upcoming"
            action={
              <Link href="/events" className={quietLink}>
                All events
              </Link>
            }
          >
            {events.length === 0 ? (
              <EmptyState
                title="Nothing on the calendar"
                action={
                  <Link href="/events/new" className="text-[13px] font-medium text-foreground underline underline-offset-4">
                    Create an event
                  </Link>
                }
              />
            ) : (
              <EventRows events={events.slice(0, 4)} timeZone={timeZone} />
            )}
          </Section>

          <Section
            title="Announcements"
            action={
              <Link href="/comms" className={quietLink}>
                {announcements.length === 0 ? "Post one" : "All"}
              </Link>
            }
          >
            {announcements.length === 0 ? <EmptyState title="No announcements yet" /> : <AnnouncementRows items={announcements.slice(0, 3)} />}
          </Section>
        </div>
      </div>
    </div>
  );
}
