"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { Calendar, CalendarDays, LayoutGrid, Plus, X } from "lucide-react";
import {
  Button, EmptyState, PageHeader,
  SearchInput, Skeleton,
} from "@/components/ui";
import type { Event } from "@/types";
import { EventRow } from "@/components/events/event-row";
import { eventEndsAt } from "@/lib/event-time";
import { EventsCalendarGrid } from "@/components/events/events-calendar-grid";
import { usePermissions } from "@/hooks/use-permissions";
import { useOrg } from "@/hooks/use-org";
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
  const { orgId, loading: orgLoading } = useOrg();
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
      return e.starts_at.slice(0, 10) === selectedDate;
    }

    return true;
  });

  return (
    <div className="ds-page-stack">
      <PageHeader
        title="Events"
        description="RSVP, check in and see what is coming up."
        action={
          !permLoading && can("manage_events") ? (
            <Link href="/events/new">
              <Button size="sm" icon={<Plus size={14} />}>New event</Button>
            </Link>
          ) : undefined
        }
      />

      <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
        <div className="flex gap-1 p-1 rounded-lg bg-surface-1 border border-border w-fit">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => { setTab(t.id); setSelectedDate(null); }}
              className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                tab === t.id
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex gap-1 p-1 rounded-lg bg-surface-1 border border-border w-fit">
          <button
            type="button"
            onClick={() => switchView("list")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
              viewMode === "list" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <LayoutGrid size={14} />
            List
          </button>
          <button
            type="button"
            onClick={() => switchView("calendar")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
              viewMode === "calendar" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <CalendarDays size={14} />
            Calendar
          </button>
        </div>
      </div>

      <SearchInput
        value={query}
        onChange={setQuery}
        placeholder="Search events..."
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
              {new Date(`${selectedDate}T12:00:00`).toLocaleDateString(undefined, {
                weekday: "long",
                month: "long",
                day: "numeric",
              })}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setSelectedDate(null)}
            className="inline-flex items-center gap-1 text-greek-600 hover:underline"
          >
            <X size={12} />
            Show all
          </button>
        </div>
      )}

      {(loading || orgLoading) ? (
        <div className="space-y-2" aria-busy="true" aria-label="Loading events">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-16 rounded-[10px]" />
          ))}
        </div>
      ) : loadError ? (
        <EmptyState
          icon={<Calendar size={24} />}
          title="Events could not be loaded"
          description="Check your connection and try again."
          action={<Button size="sm" variant="secondary" onClick={loadEvents}>Try again</Button>}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Calendar size={24} />}
          title={
            selectedDate
              ? "Nothing on this day"
              : tab === "upcoming"
                ? "No upcoming events"
                : tab === "past"
                  ? "No past events"
                  : "No drafts"
          }
          description={
            selectedDate
              ? "Pick another day on the calendar or clear the filter."
              : tab === "upcoming" && !permLoading && can("manage_events")
                ? "Use New event to add the next one."
                : "Nothing to show here yet."
          }
        />
      ) : (
        <>
          <ul className="m-0 list-none divide-y divide-border overflow-hidden rounded-[10px] border border-border bg-card p-0">
            {filtered.slice(0, 50).map((event) => (
              <EventRow key={event.id} event={event} canCheckIn={!permLoading && can("manage_events")} />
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
