"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { CalendarDays, LayoutGrid, Plus, X } from "lucide-react";
import {
  Button, EmptyState, ErrorState, PageHeader,
  SearchInput, Skeleton, Tabs,
} from "@/components/ui";
import type { Event } from "@/types";
import { EventRow } from "@/components/events/event-row";
import { eventEndsAt } from "@/lib/event-time";
import { EventsCalendarGrid } from "@/components/events/events-calendar-grid";
import { usePermissions } from "@/hooks/use-permissions";
import { useOrg } from "@/hooks/use-org";
import { dateKeyInZone } from "@/lib/datetime";
import { formatDate } from "@/lib/utils";
import {
  getEventsViewPreference,
  setEventsViewPreference,
  type EventsViewMode,
} from "@/lib/events-view-preference";

const TABS = [
  { id: "upcoming", label: "Upcoming" },
  { id: "past", label: "Past" },
  { id: "draft", label: "Drafts" },
];

export default function EventsPage() {
  const { orgId, orgTimeZone, loading: orgLoading } = useOrg();
  const { can, loading: permLoading } = usePermissions();
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("upcoming");
  const [query, setQuery] = useState("");
  const [viewMode, setViewMode] = useState<EventsViewMode>("list");
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    setViewMode(getEventsViewPreference());
  }, []);

  function switchView(mode: EventsViewMode) {
    setViewMode(mode);
    setEventsViewPreference(mode);
    if (mode === "list") setSelectedDate(null);
  }

  const loadEvents = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    setLoadError(false);
    let all: Event[];
    try {
      const res = await fetch(`/api/events?org_id=${encodeURIComponent(orgId)}`);
      if (!res.ok) throw new Error(String(res.status));
      all = (await res.json()) as Event[];
    } catch {
      setLoadError(true);
      setLoading(false);
      return;
    }
    const now = new Date();

    // An event stays under "Upcoming" until it is over, so it is still there
    // when people are being checked in.
    const filteredByTab = all.filter((e) => {
      if (tab === "draft") return e.status === "draft";
      if (e.status === "draft") return false;
      const over = eventEndsAt(e) <= now;
      return tab === "past" ? over : !over;
    });

    filteredByTab.sort((a, b) => {
      const ta = new Date(a.starts_at).getTime();
      const tb = new Date(b.starts_at).getTime();
      return tab === "past" ? tb - ta : ta - tb;
    });

    setEvents(filteredByTab);
    setLoading(false);
  }, [orgId, tab]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  const filtered = events.filter((e) => {
    const matchesQuery =
      !query ||
      e.title.toLowerCase().includes(query.toLowerCase()) ||
      (e.location ?? "").toLowerCase().includes(query.toLowerCase());

    if (!matchesQuery) return false;

    if (viewMode === "calendar" && selectedDate) {
      return dateKeyInZone(e.starts_at, orgTimeZone) === selectedDate;
    }

    return true;
  });

  return (
    <div className="ds-page-stack">
      <PageHeader
        title="Events"
                action={
          !permLoading && can("manage_events") ? (
            <Button asChild size="sm">
              <Link href="/events/new"><Plus size={14} aria-hidden />New event</Link>
            </Button>
          ) : undefined
        }
      />

      <div className="flex items-end justify-between gap-3 border-b border-border">
        <Tabs
          className="border-b-0"
          tabs={TABS.map((t) => ({ id: t.id, label: t.label }))}
          active={tab}
          onChange={(id) => { setTab(id); setSelectedDate(null); }}
        />
        <div role="group" aria-label="View" className="mb-1.5 flex shrink-0 gap-0.5 rounded-control bg-bg-subtle p-0.5">
          {([
            { id: "list", label: "List", Icon: LayoutGrid },
            { id: "calendar", label: "Calendar", Icon: CalendarDays },
          ] as const).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={viewMode === id}
              onClick={() => switchView(id)}
              className={`flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-sm border-0 px-2.5 text-[13px] font-medium transition-colors duration-fast ${
                viewMode === id ? "bg-bg-raised text-foreground" : "bg-transparent text-muted hover:text-foreground"
              }`}
            >
              <Icon size={14} aria-hidden />
              <span className="hidden sm:inline">{label}</span>
              <span className="sr-only sm:hidden">{label}</span>
            </button>
          ))}
        </div>
      </div>

      <SearchInput
        value={query}
        onChange={setQuery}
        placeholder="Search events"
      />

      {viewMode === "calendar" && !loading && !orgLoading && (
        <EventsCalendarGrid
          events={events}
          selectedDate={selectedDate}
          onSelectDate={setSelectedDate}
        />
      )}

      {viewMode === "calendar" && selectedDate && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span>
            Showing events on{" "}
            <span className="font-medium text-foreground">
              {formatDate(selectedDate, "EEEE, MMMM d")}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setSelectedDate(null)}
            className="inline-flex min-h-11 items-center gap-1 border-0 bg-transparent p-0 font-medium text-foreground underline underline-offset-4"
          >
            <X size={12} />
            Show all
          </button>
        </div>
      )}

      {(loading || orgLoading) ? (
        <div aria-busy="true" aria-label="Loading events">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex min-h-[60px] items-center gap-3 border-b border-border py-2">
              <Skeleton className="h-9 w-9" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3.5" style={{ maxWidth: 200 }} />
                <Skeleton className="h-3" style={{ maxWidth: 140 }} />
              </div>
            </div>
          ))}
        </div>
      ) : loadError ? (
        <ErrorState title="Could not load events" description="Check your connection and try again." onRetry={loadEvents} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title={
            selectedDate
              ? "Nothing on this day"
              : query
                ? "No events match that search"
                : tab === "upcoming"
                  ? "Nothing on the calendar yet"
                  : tab === "past"
                    ? "No past events"
                    : "No drafts"
          }
          description={selectedDate ? "Pick another day or clear the filter." : undefined}
          action={
            !selectedDate && !query && tab === "upcoming" && !permLoading && can("manage_events") ? (
              <Link href="/events/new" className="text-[13px] font-medium text-foreground underline underline-offset-4">
                Create an event
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <ul className="m-0 list-none p-0">
            {filtered.slice(0, 50).map((event) => (
              <EventRow key={event.id} event={event} canCheckIn={!permLoading && can("scan_tickets")} />
            ))}
          </ul>
          {filtered.length > 50 && (
            <p className="m-0 text-[13px] text-muted">Showing the first 50 of {filtered.length}. Search to narrow the list.</p>
          )}
        </>
      )}
    </div>
  );
}
