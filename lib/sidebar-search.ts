import type { Permission } from "@/lib/permissions";
import type { SidebarSectionDef } from "@/lib/sidebar-navigation";
import { DEFAULT_FEATURE_FLAGS } from "@/lib/platform-feature-flags";
import { isPathAllowedByFeatureFlags } from "@/lib/platform-feature-routes";

/**
 * Search that finds people, events and pages, and starts common actions.
 * It never shows something the person can't open: officer pages need one of
 * their permissions, people need view_roster, and actions need the permission
 * their page asks for. Pages and routes still make their own checks.
 */
export type SearchKind = "action" | "page" | "person" | "event";

export interface SearchResult {
  id: string;
  kind: SearchKind;
  label: string;
  detail?: string;
  href: string;
}

/**
 * Pages only officers can use: a plain member gets a locked or empty page.
 * Search shows each only to people with one of these permissions. Pages that
 * have a member part too (risk reports, new member modules, your standards,
 * bid votes) stay findable for everyone.
 */
export const OFFICER_PAGES: Record<string, Permission[]> = {
  // Greek
  "/admin": ["manage_org_settings"],
  "/reports": ["view_reports"],
  "/transition": ["manage_tasks"],
  "/health": ["manage_org_settings", "view_reports"],
  "/finance": ["manage_budget", "manage_payments", "view_payments"],
  "/vendors": ["manage_vendors"],
  "/alumni": ["manage_alumni"],
  "/social-calendar": ["manage_social"],
  "/social-assets": ["manage_social"],
  "/social-collab": ["manage_social"],
  "/interchapter": ["manage_interchapter"],
  // Sports
  "/injuries": ["view_injuries"],
  "/tryouts": ["manage_tryouts"],
  "/coaches": ["edit_roster"],
  // Club
  "/club/membership": ["edit_roster"],
};

interface ActionDef {
  id: string;
  label: string;
  detail?: string;
  /** Other words people use for it. */
  words: string[];
  href: string;
  permission?: Permission;
}

/**
 * Each action opens the page where it is done. `?new=1` opens the form at once
 * once that page reads it (pull request #482); until then the page just opens.
 */
const ACTIONS: ActionDef[] = [
  { id: "remind-unpaid", label: "Remind unpaid members", detail: "Opens Dues, where Remind is", words: ["remind", "unpaid", "dues", "late", "owe", "nudge"], href: "/payments", permission: "manage_payments" },
  { id: "new-charge", label: "New charge", words: ["charge", "bill", "dues", "fee", "invoice"], href: "/payments?new=1", permission: "manage_payments" },
  { id: "new-event", label: "New event", words: ["event", "create", "schedule", "party", "meeting"], href: "/events/new", permission: "manage_events" },
  { id: "message", label: "Message someone", words: ["message", "text", "dm", "chat", "write"], href: "/chats?new=1" },
  { id: "reimburse", label: "Request reimbursement", words: ["reimbursement", "receipt", "paid back", "expense"], href: "/reimbursements?new=1" },
  { id: "new-task", label: "New task", words: ["task", "todo", "to-do", "assign"], href: "/tasks" },
];

/** With nothing typed: the actions this person can start. */
function allowedActions(can: (permission: Permission) => boolean, featureFlags: Record<string, boolean>): ActionDef[] {
  const flags = { ...DEFAULT_FEATURE_FLAGS, ...featureFlags };
  return ACTIONS.filter(
    (action) => (!action.permission || can(action.permission)) && isPathAllowedByFeatureFlags(action.href.split("?")[0], flags),
  );
}

const actionResult = (action: ActionDef): SearchResult => ({
  id: `action-${action.id}`,
  kind: "action",
  label: action.label,
  detail: action.detail,
  href: action.href,
});

export function actionsFor(can: (permission: Permission) => boolean, featureFlags: Record<string, boolean> = {}): SearchResult[] {
  return allowedActions(can, featureFlags).map(actionResult);
}

function normalize(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
}

/** 0 when it doesn't match; higher is better. Starts of words beat the middle. */
export function matchScore(query: string, ...texts: string[]): number {
  const q = normalize(query);
  if (!q) return 0;
  let best = 0;
  for (const raw of texts) {
    const t = normalize(raw);
    if (!t) continue;
    if (t === q) best = Math.max(best, 4);
    else if (t.startsWith(q)) best = Math.max(best, 3);
    else if (t.split(/[\s/&,-]+/).some((word) => word.startsWith(q))) best = Math.max(best, 2);
    else if (t.includes(q)) best = Math.max(best, 1);
  }
  return best;
}

export interface SearchSources {
  sections: SidebarSectionDef[];
  people: Array<{ id: string; name: string; detail?: string | null }>;
  events: Array<{ id: string; title: string; when?: string | null }>;
}

const KIND_ORDER: Record<SearchKind, number> = { action: 0, person: 1, event: 2, page: 3 };
export const SEARCH_LIMIT = 8;

export function canOpenPage(href: string, can: (permission: Permission) => boolean): boolean {
  const path = href.split("?")[0];
  const needs = Object.entries(OFFICER_PAGES).find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`))?.[1];
  return !needs || needs.some(can);
}

export function searchAll(
  query: string,
  sources: SearchSources,
  can: (permission: Permission) => boolean,
  featureFlags: Record<string, boolean> = {},
): SearchResult[] {
  const scored: Array<{ result: SearchResult; score: number }> = [];
  const push = (result: SearchResult, score: number) => {
    if (score > 0) scored.push({ result, score });
  };

  for (const action of allowedActions(can, featureFlags)) {
    push(actionResult(action), matchScore(query, action.label, ...action.words));
  }

  const seen = new Set<string>();
  for (const section of sources.sections) {
    for (const item of section.items) {
      if (seen.has(item.href) || !canOpenPage(item.href, can)) continue;
      seen.add(item.href);
      push({ id: `page-${item.href}`, kind: "page", label: item.label, detail: section.title, href: item.href }, matchScore(query, item.label));
    }
  }

  if (can("view_roster")) {
    for (const person of sources.people) {
      push({ id: `person-${person.id}`, kind: "person", label: person.name, detail: person.detail ?? undefined, href: `/roster/${person.id}` }, matchScore(query, person.name));
    }
  }

  for (const event of sources.events) {
    push({ id: `event-${event.id}`, kind: "event", label: event.title, detail: event.when ?? undefined, href: `/events/${event.id}` }, matchScore(query, event.title));
  }

  return scored
    .sort((a, b) => b.score - a.score || KIND_ORDER[a.result.kind] - KIND_ORDER[b.result.kind] || a.result.label.localeCompare(b.result.label))
    .slice(0, SEARCH_LIMIT)
    .map((entry) => entry.result);
}
