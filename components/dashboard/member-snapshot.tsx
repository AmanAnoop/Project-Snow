import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Badge, Button, EmptyState, Section } from "@/components/ui";
import { NmeProgressBanner } from "@/components/nme/nme-progress-banner";
import { DuesLink } from "@/components/dashboard/dues-link";
import { AnnouncementRows, EventRows, type OverviewAnnouncement } from "@/components/dashboard/officer-overview";
import { formatDateTime } from "@/lib/utils";
import type { Event, MemberProfile, Task } from "@/types";

interface MemberSnapshotProps {
  profile: MemberProfile | null;
  events: Event[];
  myTasks: Task[];
  announcements?: OverviewAnnouncement[];
}

const row = "flex min-h-12 items-center gap-3 border-b border-border py-2 text-sm";
const quietLink = "ds-tap text-xs font-medium text-muted no-underline hover:text-foreground";

function Dot({ tone }: { tone: "ok" | "warn" | "late" }) {
  const color = tone === "ok" ? "var(--color-success)" : tone === "late" ? "var(--color-error)" : "var(--color-warning)";
  return <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />;
}

/** A member's first screen: what they owe or must do, then what's coming. */
export function MemberSnapshot({ profile, events, myTasks, announcements }: MemberSnapshotProps) {
  const paymentOk = profile?.payment_status === "current";
  const formsOk = !profile || profile.forms_required <= 0 || profile.forms_completed >= profile.forms_required;

  return (
    <div className="flex flex-col gap-8">
      {profile?.org_id && <NmeProgressBanner orgId={profile.org_id} />}

      <Section title="For you">
        {!profile ? (
          <EmptyState
            title="Your profile is not linked to the roster yet"
            description="Finish your profile so officers can reach you."
            action={
              <Link href="/profile" className="text-[13px] font-medium text-foreground underline underline-offset-4">
                Open profile
              </Link>
            }
          />
        ) : (
          <ul className="m-0 list-none p-0">
            <li className={row}>
              <Dot tone={paymentOk ? "ok" : "late"} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-foreground">Dues</span>
                <span className="block text-xs text-muted">{paymentOk ? "You are paid up" : "You have a balance to pay"}</span>
              </span>
              {paymentOk ? (
                <Badge label="Paid" color="green" />
              ) : (
                <DuesLink orgId={profile.org_id} payLabel="Pay dues" size="sm" />
              )}
            </li>
            {!formsOk && (
              <li className={row}>
                <Dot tone="warn" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-foreground">Forms</span>
                  <span className="block text-xs text-muted">
                    {profile.forms_completed} of {profile.forms_required} done
                  </span>
                </span>
                <Button asChild variant="secondary" size="sm">
                  <Link href="/forms">Finish forms</Link>
                </Button>
              </li>
            )}
            {myTasks.map((t) => {
              const overdue = Boolean(t.due_date && new Date(t.due_date) < new Date());
              return (
                <li key={t.id}>
                  <Link href="/tasks" className={`${row} no-underline transition-colors duration-fast hover:bg-bg-subtle`}>
                    <Dot tone={overdue ? "late" : "warn"} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-foreground">{t.title}</span>
                      {t.due_date ? <span className="block text-xs text-muted">{overdue ? "Overdue" : `Due ${formatDateTime(t.due_date)}`}</span> : null}
                    </span>
                    <ChevronRight size={14} aria-hidden className="shrink-0 text-tertiary" />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section
        title="Upcoming"
        action={
          <Link href="/events" className={quietLink}>
            All events
          </Link>
        }
      >
        {events.length === 0 ? <EmptyState title="Nothing on the calendar yet" /> : <EventRows events={events.slice(0, 4)} />}
      </Section>

      {announcements ? (
        <Section
          title="Announcements"
          action={
            announcements.length > 0 ? (
              <Link href="/comms" className={quietLink}>
                All
              </Link>
            ) : undefined
          }
        >
          {announcements.length === 0 ? <EmptyState title="No announcements yet" /> : <AnnouncementRows items={announcements.slice(0, 4)} />}
        </Section>
      ) : null}
    </div>
  );
}
