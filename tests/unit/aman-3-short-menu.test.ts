import { describe, expect, it } from "vitest";
import { buildSidebarNavigation } from "@/lib/sidebar-navigation";
import { buildShortMenu, groupTabsFor, MEMBER_LIMIT, OFFICER_LIMIT, PAGE_GROUPS } from "@/lib/sidebar-short-menu";
import type { ProductId } from "@/lib/org-product";

const greek = buildSidebarNavigation("greek", { hasGreekMembership: true });
const member = () => false;
const officer = (...perms: string[]) => (p: string) => perms.includes(p);
const hrefs = (items: Array<{ href: string }>) => items.map((i) => i.href);
const moreHrefs = (menu: ReturnType<typeof buildShortMenu>) => menu.moreSections.flatMap((s) => hrefs(s.items));

describe("short menu", () => {
  it("gives a plain member five links", () => {
    const menu = buildShortMenu(greek, "greek", member);
    expect(menu.officer).toBe(false);
    expect(menu.primaryItems.map((i) => i.label)).toEqual(["Home", "Events", "Dues", "Messages", "Alerts"]);
    expect(menu.primaryItems.length).toBeLessThanOrEqual(MEMBER_LIMIT);
  });

  it("gives an officer at most eight, with one more for their seat", () => {
    const recruiter = buildShortMenu(greek, "greek", officer("manage_recruitment"));
    expect(recruiter.officer).toBe(true);
    expect(recruiter.primaryItems.length).toBeLessThanOrEqual(OFFICER_LIMIT);
    expect(recruiter.primaryItems.map((i) => i.label)).toEqual(["Home", "Events", "Members", "Dues", "Messages", "Alerts", "Tasks", "Recruitment"]);
    const risk = buildShortMenu(greek, "greek", officer("manage_events", "manage_incidents"));
    expect(risk.primaryItems.at(-1)?.label).toBe("Risk");
    const treasurer = buildShortMenu(greek, "greek", officer("manage_payments"));
    expect(treasurer.primaryItems.length).toBe(7);
  });

  it("shows the member links while permissions are loading", () => {
    const menu = buildShortMenu(greek, "greek", () => true, true);
    expect(menu.officer).toBe(false);
    expect(menu.primaryItems).toHaveLength(MEMBER_LIMIT);
    expect(moreHrefs(menu)).not.toContain("/admin");
  });

  it("puts related pages behind one link", () => {
    const menu = buildShortMenu(greek, "greek", member);
    const more = moreHrefs(menu);
    expect(more).not.toContain("/comms");
    expect(more).not.toContain("/feed");
    expect(more.filter((h) => ["/social", "/social-calendar", "/social-collab", "/social-assets", "/event-memories"].includes(h))).toEqual(["/social"]);
    expect(more.filter((h) => ["/attendance-points", "/engagement", "/study-hours"].includes(h))).toEqual(["/attendance-points"]);
    const labels = menu.moreSections.flatMap((s) => s.items.map((i) => i.label));
    expect(labels).toContain("Photos & social");
    expect(labels).toContain("Points");
  });

  it("is shorter than today's menu", () => {
    const today = greek.flatMap((s) => s.items).length;
    const menu = buildShortMenu(greek, "greek", officer("manage_org_settings", "view_reports"));
    expect(menu.primaryItems.length + moreHrefs(menu).length).toBeLessThanOrEqual(today - 8);
  });

  it("leaves out Admin and Reports for people who would only see a locked page", () => {
    expect(moreHrefs(buildShortMenu(greek, "greek", member))).not.toContain("/admin");
    expect(moreHrefs(buildShortMenu(greek, "greek", member))).not.toContain("/reports");
    const admin = buildShortMenu(greek, "greek", officer("manage_org_settings", "view_reports"));
    expect(moreHrefs(admin)).toEqual(expect.arrayContaining(["/admin", "/reports"]));
  });

  it("sends a group's link to its first page the person still has", () => {
    const noChats = greek.map((s) => ({ ...s, items: s.items.filter((i) => i.href !== "/chats") }));
    const messages = buildShortMenu(noChats, "greek", member).primaryItems.find((i) => i.label === "Messages");
    expect(messages?.href).toBe("/comms");
    const noSocial = greek.map((s) => ({ ...s, items: s.items.filter((i) => i.href !== "/social") }));
    const photos = buildShortMenu(noSocial, "greek", member).moreSections.flatMap((s) => s.items).filter((i) => i.label === "Photos & social");
    expect(photos.map((i) => i.href)).toEqual(["/social-calendar"]);
  });

  it("never lists a link twice", () => {
    for (const can of [member, officer("manage_recruitment", "manage_org_settings", "view_reports")]) {
      const menu = buildShortMenu(greek, "greek", can);
      const all = [...hrefs(menu.primaryItems), ...moreHrefs(menu)];
      expect(new Set(all).size).toBe(all.length);
    }
  });

  it("keeps every old address one tap away: in the menu, or as a tab on its group", () => {
    const products: ProductId[] = ["greek", "sports", "club"];
    for (const product of products) {
      const sections = buildSidebarNavigation(product, { hasGreekMembership: product === "greek" });
      const menu = buildShortMenu(sections, product, officer("manage_org_settings", "view_reports", "manage_recruitment"));
      const reachable = new Set([...hrefs(menu.primaryItems), ...moreHrefs(menu)]);
      for (const href of sections.flatMap((s) => hrefs(s.items))) {
        const viaTab = groupTabsFor(href, sections).some((tab) => tab.href === href);
        expect(reachable.has(href) || viaTab, `${product} ${href}`).toBe(true);
      }
    }
  });
});

describe("group tabs", () => {
  it("shows the group's pages, with the current one marked", () => {
    const tabs = groupTabsFor("/comms", greek);
    expect(tabs.map((t) => t.tab)).toEqual(["Chats", "Announcements", "Feed"]);
    expect(tabs.find((t) => t.active)?.href).toBe("/comms");
  });

  it("only offers pages this organization has", () => {
    const sports = buildSidebarNavigation("sports", {});
    const tabs = groupTabsFor("/social", sports).map((t) => t.href);
    expect(tabs).not.toContain("/social-collab");
    expect(tabs).toEqual(["/social", "/yearbook"]);
  });

  it("stays off pages inside a group page, like a chat room or a print page", () => {
    expect(groupTabsFor("/chats/room-1", greek)).toEqual([]);
    expect(groupTabsFor("/yearbook/print", buildSidebarNavigation("sports", {}))).toEqual([]);
  });

  it("follows the pages the person hid from their menu", () => {
    const hidden = greek.map((s) => ({ ...s, items: s.items.filter((i) => i.href !== "/feed") }));
    expect(groupTabsFor("/chats", hidden).map((t) => t.tab)).toEqual(["Chats", "Announcements"]);
  });

  it("shows nothing off a grouped page", () => {
    expect(groupTabsFor("/events", greek)).toEqual([]);
    expect(PAGE_GROUPS.length).toBe(3);
  });
});
