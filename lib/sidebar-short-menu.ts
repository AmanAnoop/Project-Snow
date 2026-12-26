import type { Permission } from "@/lib/permissions";
import type { ProductId } from "@/lib/org-product";
import type { SidebarNavItemDef, SidebarSectionDef } from "@/lib/sidebar-navigation";

/**
 * Related pages that share one menu link and show tabs at the top. The pages
 * keep their own addresses, so every old link still works.
 */
export interface PageGroup {
  id: string;
  /** The one menu link's words. */
  label: string;
  /** In tab order. The first one the person has is where the link goes. */
  pages: Array<{ href: string; tab: string }>;
}

export const PAGE_GROUPS: readonly PageGroup[] = [
  {
    id: "messages",
    label: "Messages",
    pages: [
      { href: "/chats", tab: "Chats" },
      { href: "/comms", tab: "Announcements" },
      { href: "/feed", tab: "Feed" },
    ],
  },
  {
    id: "photos",
    label: "Photos & social",
    pages: [
      { href: "/social", tab: "Photos" },
      { href: "/social-calendar", tab: "Social media" },
      { href: "/social-collab", tab: "Collab" },
      { href: "/social-assets", tab: "Assets" },
      { href: "/event-memories", tab: "Memories" },
      { href: "/yearbook", tab: "Yearbook" },
    ],
  },
  {
    id: "points",
    label: "Points",
    pages: [
      { href: "/attendance-points", tab: "Points" },
      { href: "/engagement", tab: "Engagement" },
      { href: "/study-hours", tab: "Study hours" },
    ],
  },
];

function under(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The group a page belongs to, if any. */
export function pageGroupFor(pathname: string): PageGroup | null {
  return PAGE_GROUPS.find((group) => group.pages.some((page) => under(pathname, page.href))) ?? null;
}

/** Any of these makes someone an officer for the menu. */
const OFFICER_PERMISSIONS: Permission[] = [
  "manage_org_settings",
  "manage_events",
  "manage_payments",
  "manage_budget",
  "manage_recruitment",
  "manage_incidents",
  "manage_standards",
  "manage_tasks",
  "send_announcements",
  "edit_roster",
  "admin",
];

/** Pages that only show something to people with one of these permissions. */
const NEEDS: Record<string, Permission[]> = {
  "/admin": ["manage_org_settings"],
  "/reports": ["view_reports"],
};

export const MEMBER_LIMIT = 5;
export const OFFICER_LIMIT = 8;

export interface ShortMenu {
  primaryItems: SidebarNavItemDef[];
  moreSections: SidebarSectionDef[];
  officer: boolean;
}

/**
 * The short menu: a few links chosen from the person's permissions, then the
 * rest under More, with related pages behind one link. While permissions are
 * loading it shows the member menu, which is never longer than the officer one.
 */
export function buildShortMenu(
  sections: SidebarSectionDef[],
  product: ProductId,
  can: (permission: Permission) => boolean,
  loading = false,
): ShortMenu {
  const has = (permission: Permission) => !loading && can(permission);
  const officer = OFFICER_PERMISSIONS.some(has);
  const allowed = (href: string) => !NEEDS[href] || NEEDS[href].some(has);
  const home = product === "sports" ? "/sports" : product === "club" ? "/club" : "/dashboard";

  // A grouped page stands in for its whole group, under the group's name.
  const all = sections.flatMap((section) => section.items).filter((item) => allowed(item.href));
  const byHref = new Map(all.map((item) => [item.href, item]));
  const groupLink = (group: PageGroup): SidebarNavItemDef | null => {
    const first = group.pages.map((page) => byHref.get(page.href)).find(Boolean);
    return first ? { ...first, label: group.label } : null;
  };

  const pick = (href: string, label?: string): SidebarNavItemDef | null => {
    const group = PAGE_GROUPS.find((g) => g.pages[0].href === href);
    if (group) return groupLink(group);
    const item = byHref.get(href);
    return item ? { ...item, label: label ?? item.label } : null;
  };

  const memberOrder: Array<[string, string?]> = [[home, "Home"], ["/events"], ["/payments", "Dues"], ["/chats"], ["/notifications", "Alerts"]];
  const officerOrder: Array<[string, string?]> = [
    [home, "Home"],
    ["/events"],
    ["/roster", "Members"],
    ["/payments", "Dues"],
    ["/chats"],
    ["/notifications", "Alerts"],
    ["/tasks"],
  ];
  // One more link for the seat this officer holds, most specific first.
  const seat: Array<[Permission[], string, string]> = [
    [["manage_recruitment", "view_recruitment"], "/pnm", "Recruitment"],
    [["manage_incidents", "view_incidents"], "/risk", "Risk"],
    [["manage_budget"], "/finance", "Budget"],
    [["manage_standards", "view_standards"], "/standards", "Standards"],
  ];

  const order = officer ? [...officerOrder] : memberOrder;
  if (officer) {
    const extra = seat.find(([perms, href]) => perms.some(has) && byHref.has(href));
    if (extra) order.push([extra[1], extra[2]]);
  }
  const limit = officer ? OFFICER_LIMIT : MEMBER_LIMIT;
  const primaryItems = order
    .map(([href, label]) => pick(href, label))
    .filter((item): item is SidebarNavItemDef => Boolean(item))
    .slice(0, limit);

  const grouped = new Set(PAGE_GROUPS.flatMap((group) => group.pages.map((page) => page.href)));
  const taken = new Set(primaryItems.map((item) => item.href));
  // A group already in the main links (Messages) takes its other pages with it.
  for (const group of PAGE_GROUPS) {
    if (group.pages.some((page) => taken.has(page.href))) group.pages.forEach((page) => taken.add(page.href));
  }

  const moreSections = sections
    .map((section) => {
      const items: SidebarNavItemDef[] = [];
      for (const item of section.items) {
        if (!allowed(item.href) || taken.has(item.href)) continue;
        if (grouped.has(item.href)) {
          const group = PAGE_GROUPS.find((g) => g.pages.some((page) => page.href === item.href))!;
          const link = groupLink(group);
          if (link) items.push(link);
          group.pages.forEach((page) => taken.add(page.href));
          continue;
        }
        items.push(item);
        taken.add(item.href);
      }
      return { ...section, items };
    })
    .filter((section) => section.items.length > 0);

  return { primaryItems, moreSections, officer };
}

/**
 * The tabs for the group this page is in: only pages the person's menu has.
 * Only on a group's own pages, not inside them (a chat room, a print page).
 */
export function groupTabsFor(pathname: string, sections: SidebarSectionDef[]): Array<{ href: string; tab: string; active: boolean }> {
  const group = PAGE_GROUPS.find((g) => g.pages.some((page) => page.href === pathname));
  if (!group) return [];
  const present = new Set(sections.flatMap((section) => section.items.map((item) => item.href)));
  const tabs = group.pages.filter((page) => present.has(page.href));
  if (tabs.length < 2) return [];
  return tabs.map((page) => ({ ...page, active: page.href === pathname }));
}
