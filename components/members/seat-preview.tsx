"use client";

import { Eye } from "lucide-react";
import { AvatarStack, Section } from "@/components/ui";
import { PERMISSION_LABELS, type Permission } from "@/lib/permissions";

/**
 * What someone in a seat would see (#290): the chapter's menu, the pages where
 * they can make changes, what they can do, and a sample Home. Every person and number here is made up, so nothing real or
 * private can show. Nothing here can be pressed to change anything.
 */

export interface PreviewSeat {
  id: string;
  title: string;
  permissions: Permission[];
}

/** Areas where a permission lets them make changes, in menu order. */
const PAGES: Array<{ label: string; any: Permission[] }> = [
  { label: "Members", any: ["view_roster", "edit_roster"] },
  { label: "Dues", any: ["view_payments", "manage_payments"] },
  { label: "Budget & Finance", any: ["manage_budget"] },
  { label: "Communications", any: ["send_announcements", "send_mass_texts"] },
  { label: "Recruitment", any: ["view_recruitment", "manage_recruitment"] },
  { label: "Housing", any: ["manage_housing"] },
  { label: "Risk Management", any: ["view_incidents", "manage_incidents"] },
  { label: "Standards", any: ["view_standards", "manage_standards"] },
  { label: "Tasks", any: ["manage_tasks"] },
  { label: "Documents", any: ["view_documents", "manage_documents"] },
  { label: "Reports", any: ["view_reports"] },
  { label: "New members", any: ["manage_nme"] },
  { label: "Philanthropy", any: ["manage_philanthropy"] },
  { label: "Governance", any: ["manage_governance"] },
  { label: "Settings", any: ["manage_org_settings", "admin"] },
];

export function changeAreas(permissions: readonly Permission[]): string[] {
  const has = new Set(permissions);
  return PAGES.filter((p) => p.any.some((k) => has.has(k))).map((p) => p.label);
}

/** Made-up people for the sample Home. Never names from the chapter. */
export const EXAMPLE_PEOPLE = ["Jordan Example", "Riley Sample", "Casey Demo", "Avery Test"];

interface SampleCard {
  title: string;
  line: string;
  people?: string[];
}

/** One sample card per kind of work the seat does, with made-up numbers. */
export function sampleHome(permissions: readonly Permission[]): SampleCard[] {
  const has = new Set(permissions);
  const cards: SampleCard[] = [];
  if (has.has("manage_payments") || has.has("view_payments")) {
    cards.push({ title: "Dues", line: "4 members owe $820 in total.", people: EXAMPLE_PEOPLE.slice(0, 3) });
  }
  if (has.has("manage_budget")) cards.push({ title: "Budget", line: "Formal has $350 of $1,200 left." });
  if (has.has("manage_events")) cards.push({ title: "Events", line: "Mixer on Friday needs a sober monitor." });
  if (has.has("send_announcements")) cards.push({ title: "Communications", line: "One announcement is waiting to be posted." });
  if (has.has("manage_housing")) cards.push({ title: "Housing", line: "Room 102 has an open repair.", people: EXAMPLE_PEOPLE.slice(1, 2) });
  if (has.has("view_recruitment") || has.has("manage_recruitment")) cards.push({ title: "Recruitment", line: "6 new recruits this week." });
  if (has.has("manage_incidents") || has.has("view_incidents")) cards.push({ title: "Risk", line: "No open incident reports." });
  if (has.has("edit_roster")) cards.push({ title: "Members", line: "2 people are waiting on an invite.", people: EXAMPLE_PEOPLE.slice(2, 4) });
  if (cards.length === 0) cards.push({ title: "Your week", line: "Chapter meeting Sunday at 7. Dues paid." });
  return cards;
}

export function SeatPreview({ seat, menu }: { seat: PreviewSeat; menu: string[] }) {
  const areas = changeAreas(seat.permissions);
  const cards = sampleHome(seat.permissions);
  return (
    <section aria-label={`Preview as ${seat.title}`} className="space-y-6">
      <p className="flex items-start gap-2 rounded-control border border-border bg-bg-subtle p-3 text-[13px] text-foreground" role="note">
        <Eye size={16} aria-hidden className="mt-0.5 shrink-0" />
        <span>
          You&apos;re seeing the app as <strong>{seat.title}</strong>. The people and numbers are examples, not your chapter&apos;s, and nothing here can be changed.
        </span>
      </p>

      <Section title="Their Home, with example data">
        <ul className="m-0 list-none divide-y divide-border p-0">
          {cards.map((card) => (
            <li key={card.title} className="flex min-h-11 items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground">{card.title}</p>
                <p className="text-[13px] text-muted">{card.line}</p>
              </div>
              {card.people && <AvatarStack people={card.people.map((name) => ({ name }))} />}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Where they can make changes" count={areas.length}>
        <p className="py-3 text-[13px] text-foreground">
          {areas.length > 0 ? areas.join(", ") : "Nowhere beyond what every member can do."}
        </p>
      </Section>

      <Section title="What they can do" count={seat.permissions.length}>
        {seat.permissions.length === 0 ? (
          <p className="py-3 text-[13px] text-muted">What every member can do, and nothing more.</p>
        ) : (
          <ul className="m-0 list-none divide-y divide-border p-0 text-[13px] text-foreground">
            {seat.permissions.map((key) => <li key={key} className="py-2">{PERMISSION_LABELS[key] ?? key}</li>)}
          </ul>
        )}
      </Section>

      <Section title="The menu everyone in your chapter sees">
        <p className="py-3 text-[13px] text-foreground">{menu.join(", ")}</p>
      </Section>
    </section>
  );
}
