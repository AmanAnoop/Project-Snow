import Link from "next/link";
import { ChevronRight, MapPin, ScanLine } from "lucide-react";
import { Badge } from "@/components/ui";
import { isCheckInOpen, isEventHappeningNow } from "@/lib/event-time";
import type { Event } from "@/types";

interface EventRowProps {
  event: Event;
  /** Officers get a direct check-in button while check-in is open. */
  canCheckIn?: boolean;
}

/** One line per event: date, what, when and where. */
export function EventRow({ event, canCheckIn = false }: EventRowProps) {
  const start = new Date(event.starts_at);
  const live = isEventHappeningNow(event);
  const showCheckIn = canCheckIn && event.status !== "draft" && isCheckInOpen(event);
  const time = start.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const weekday = start.toLocaleDateString(undefined, { weekday: "short" });

  return (
    <li className="flex items-stretch">
      <Link
        href={`/events/${event.id}`}
        className="flex min-h-[64px] min-w-0 flex-1 items-center gap-3 px-3.5 py-2.5 text-inherit no-underline hover:bg-bg-subtle"
      >
        <span
          aria-hidden
          className="flex h-11 w-11 flex-shrink-0 flex-col items-center justify-center rounded-md border border-border bg-bg-subtle leading-none"
        >
          <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">
            {start.toLocaleDateString(undefined, { month: "short" })}
          </span>
          <span className="mt-0.5 text-[16px] font-semibold text-foreground">{start.getDate()}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-[15px] font-medium leading-[22px] text-foreground">{event.title}</span>
            {live && <Badge label="Now" color="green" />}
            {event.status === "draft" && <Badge label="Draft" color="yellow" />}
          </span>
          <span className="flex items-center gap-1 truncate text-[13px] leading-[18px] text-muted">
            <span className="flex-shrink-0">
              {weekday} {time}
            </span>
            {event.location && (
              <>
                <span aria-hidden>·</span>
                <MapPin size={12} aria-hidden className="flex-shrink-0" />
                <span className="truncate">{event.location}</span>
              </>
            )}
          </span>
        </span>
        {!showCheckIn && <ChevronRight size={16} aria-hidden className="flex-shrink-0 text-tertiary" />}
      </Link>
      {showCheckIn && (
        <Link
          href={`/events/${event.id}/checkin`}
          className="ds-btn ds-btn-primary my-auto mr-3 flex-shrink-0 !px-3 no-underline sm:!px-4"
          aria-label={`Check in members for ${event.title}`}
        >
          <ScanLine size={16} aria-hidden />
          Check in
        </Link>
      )}
    </li>
  );
}
