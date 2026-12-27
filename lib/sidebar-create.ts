import type { Permission } from "@/lib/permissions";
import { isRouteAllowed } from "@/lib/org-product";
import { DEFAULT_FEATURE_FLAGS } from "@/lib/platform-feature-flags";
import { isPathAllowedByFeatureFlags } from "@/lib/platform-feature-routes";

/** What the one Create button can make. */
export type CreateKind = "event" | "charge" | "message" | "task" | "reimbursement" | "poll";

export interface CreateOption {
  kind: CreateKind;
  label: string;
  /** One line under the label that says what it is for. */
  detail: string;
  /** Made in a quick sheet right here, without leaving the page. `href` is then only the page it belongs to. */
  sheet?: true;
  /** Where it is made. `?new=1` asks the page to open its form at once; a page that does not read it just opens. */
  href: string;
  /** Needs this permission. Leave it out when every member can make it. */
  permission?: Permission;
}

const OPTIONS: readonly CreateOption[] = [
  { kind: "event", label: "Event", detail: "Pick a time and place, then share it", href: "/events/new", permission: "manage_events" },
  { kind: "charge", label: "Charge", detail: "Bill members for dues or a fee", href: "/payments?new=1", permission: "manage_payments" },
  { kind: "message", label: "Message", detail: "Write to a member or a group", href: "/chats?new=1" },
  { kind: "task", label: "Task", detail: "Something to get done, with who and when", href: "/tasks", sheet: true },
  { kind: "poll", label: "Poll", detail: "Ask people to pick one, for an event", href: "/events", permission: "manage_events", sheet: true },
  { kind: "reimbursement", label: "Reimbursement", detail: "Get paid back for something you bought", href: "/reimbursements?new=1" },
];

function pathOf(href: string) {
  return href.split("?")[0];
}

/**
 * Only what this person can make in this chapter: their permissions, the
 * pages this kind of organization has, and the platform switches (payments off
 * means no Charge). Hiding a choice here is for clarity; the
 * page and its route still check who may save.
 */
export function createOptionsFor(
  orgType: string,
  can: (permission: Permission) => boolean,
  featureFlags: Record<string, boolean> = {},
): CreateOption[] {
  const flags = { ...DEFAULT_FEATURE_FLAGS, ...featureFlags };
  return OPTIONS.filter((option) => {
    const path = pathOf(option.href);
    return (!option.permission || can(option.permission)) && isRouteAllowed(orgType, path) && isPathAllowedByFeatureFlags(path, flags);
  });
}
