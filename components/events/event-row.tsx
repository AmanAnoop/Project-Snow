import Link from "next/link";
import { ChevronRight, ScanLine } from "lucide-react";
import { Badge, Button } from "@/components/ui";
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
  const month = start.toLocaleDateString(undefined, { month: "short" });

  return (
    <li className="flex items-center border-b border-border">
      <Link
        href={`/events/${event.id}`}
        className="flex min-h-[60px] min-w-0 flex-1 items-center gap-3 py-2 text-inherit no-underline transition-colors duration-fast hover:bg-bg-subtle"
      >
        <span aria-hidden className="w-10 shrink-0 text-center text-[11px] leading-tight text-muted">
          {month}
          <b className="block text-[17px] font-semibold leading-6 text-foreground">{start.getDate()}</b>
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-medium text-foreground">{event.title}</span>
            {live && <Badge label="Now" color="green" />}
            {event.status === "draft" && <Badge label="Draft" color="yellow" />}
          </span>
          <span className="block truncate text-xs text-muted">
            {[`${weekday} ${time}`, event.location].filter(Boolean).join(" · ")}
          </span>
        </span>
        {!showCheckIn && <ChevronRight size={14} aria-hidden className="shrink-0 text-tertiary" />}
      </Link>
      {showCheckIn && (
        <Button asChild size="sm" className="ml-3 shrink-0">
          <Link href={`/events/${event.id}/checkin`} aria-label={`Check in members for ${event.title}`}>
            <ScanLine size={14} aria-hidden />
            Check in
          </Link>
        </Button>
      )}
    </li>
  );
}
