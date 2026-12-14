"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Tabs } from "@/components/ui";

export type EventPageTabId = "overview" | "plan" | "rsvps" | "photos";

const IDS: EventPageTabId[] = ["overview", "plan", "rsvps", "photos"];

function isTabId(value: string | null): value is EventPageTabId {
  return value !== null && (IDS as string[]).includes(value);
}

/**
 * The event page's top-level tabs. Panels are rendered on the server and
 * passed in; only the active one is shown. The open tab is kept in `?tab=`
 * so a link (e.g. from a to-do or a notification) can open RSVPs or Photos.
 */
export function EventPageTabs({
  overview,
  plan,
  rsvps,
  photos,
  rsvpCount,
}: {
  overview: ReactNode;
  plan: ReactNode;
  rsvps: ReactNode;
  photos: ReactNode;
  rsvpCount?: number;
}) {
  const [tab, setTab] = useState<EventPageTabId>("overview");

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("tab");
    if (isTabId(fromUrl)) setTab(fromUrl);
  }, []);

  const select = (id: string) => {
    if (!isTabId(id)) return;
    setTab(id);
    const url = new URL(window.location.href);
    if (id === "overview") url.searchParams.delete("tab");
    else url.searchParams.set("tab", id);
    window.history.replaceState(window.history.state, "", url.toString());
  };

  const panels: Record<EventPageTabId, ReactNode> = { overview, plan, rsvps, photos };

  return (
    <div className="flex flex-col gap-6">
      <Tabs
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "plan", label: "Plan" },
          { id: "rsvps", label: "RSVPs", count: rsvpCount },
          { id: "photos", label: "Photos" },
        ]}
        active={tab}
        onChange={select}
      />
      {IDS.map((id) => (
        <div key={id} role="tabpanel" hidden={tab !== id} className="flex flex-col gap-8">
          {panels[id]}
        </div>
      ))}
    </div>
  );
}
