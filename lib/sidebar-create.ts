import type { Permission } from "@/lib/permissions";
import { isRouteAllowed } from "@/lib/org-product";

/** What the one Create button can make. Polls live inside an event today, so they are made there. */
export type CreateKind = "event" | "charge" | "message" | "task" | "reimbursement";

export interface CreateOption {
  kind: CreateKind;
  label: string;
  /** One line under the label that says what it is for. */
  detail: string;
  /** Where it is made. `?new=1` opens the form straight away where the page supports it. */
  href: string;
  /** Needs this permission. Leave it out when every member can make it. */
  permission?: Permission;
}

const OPTIONS: readonly CreateOption[] = [
  { kind: "event", label: "Event", detail: "Pick a time and place, then share it", href: "/events/new", permission: "manage_events" },
  { kind: "charge", label: "Charge", detail: "Bill members for dues or a fee", href: "/payments?new=1", permission: "manage_payments" },
  { kind: "message", label: "Message", detail: "Write to a member or a group", href: "/chats?new=1" },
  { kind: "task", label: "Task", detail: "Something to get done, with who and when", href: "/tasks" },
  { kind: "reimbursement", label: "Reimbursement", detail: "Get paid back for something you bought", href: "/reimbursements?new=1" },
];

function pathOf(href: string) {
  return href.split("?")[0];
}

/**
 * Only what this person can make in this chapter: their permissions, and the
 * pages this kind of organization has. Hiding a choice here is for clarity; the
 * page and its route still check who may save.
 */
export function createOptionsFor(orgType: string, can: (permission: Permission) => boolean): CreateOption[] {
  return OPTIONS.filter((option) => (!option.permission || can(option.permission)) && isRouteAllowed(orgType, pathOf(option.href)));
}
