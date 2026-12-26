import { describe, expect, it } from "vitest";
import { getRolePermissions } from "@/lib/permissions";
import { buildSidebarNavigation } from "@/lib/sidebar-navigation";
import { actionsFor, canOpenPage, matchScore, OFFICER_PAGES, searchAll, SEARCH_LIMIT } from "@/lib/sidebar-search";

const greek = buildSidebarNavigation("greek", { hasGreekMembership: true });
const roleCan = (role: string) => {
  const perms = new Set<string>(getRolePermissions(role as never));
  return (p: string) => perms.has(p);
};
const member = roleCan("general_member");
const sources = {
  sections: greek,
  people: [{ id: "m1", name: "Riley Chen" }, { id: "m2", name: "Ana Ruiz" }],
  events: [{ id: "e1", title: "Spring formal", when: "Mar 4" }, { id: "e2", title: "Chapter meeting", when: "Jan 6" }],
};

describe("search that does things", () => {
  it("never shows a member an officer page, whatever they type", () => {
    const officerPaths = Object.keys(OFFICER_PAGES);
    const words = greek.flatMap((s) => s.items.map((i) => i.label)).flatMap((label) => [label, label.slice(0, 3)]);
    for (const word of words) {
      for (const result of searchAll(word, sources, member)) {
        if (result.kind !== "page") continue;
        expect(officerPaths.some((p) => result.href === p || result.href.startsWith(`${p}/`)), `${word} -> ${result.href}`).toBe(false);
      }
    }
  });

  it("shows officer pages to the officers who can open them", () => {
    expect(searchAll("admin", sources, roleCan("president")).map((r) => r.href)).toContain("/admin");
    expect(searchAll("risk", sources, roleCan("risk_manager")).map((r) => r.href)).toContain("/risk");
    expect(searchAll("risk", sources, roleCan("treasurer")).map((r) => r.href)).not.toContain("/risk");
  });

  it("runs actions only for people allowed to: remind unpaid is the treasurer's", () => {
    expect(searchAll("remind", sources, roleCan("treasurer"))[0]).toEqual(expect.objectContaining({ kind: "action", label: "Remind unpaid members" }));
    expect(searchAll("remind", sources, member).map((r) => r.label)).not.toContain("Remind unpaid members");
    expect(actionsFor(member).map((a) => a.label)).toEqual(["Message someone", "Request reimbursement", "New task"]);
  });

  it("finds people and events", () => {
    expect(searchAll("riley", sources, member)[0]).toEqual(expect.objectContaining({ kind: "person", href: "/roster/m1" }));
    expect(searchAll("formal", sources, member)[0]).toEqual(expect.objectContaining({ kind: "event", href: "/events/e1", detail: "Mar 4" }));
  });

  it("leaves people out for someone who can't see the roster", () => {
    expect(searchAll("riley", sources, () => false)).toEqual([]);
  });

  it("ranks the start of a word above the middle, and caps the list", () => {
    expect(matchScore("ana", "Ana Ruiz")).toBeGreaterThan(matchScore("ana", "Banana"));
    expect(matchScore("jose", "José Álvarez")).toBe(3);
    expect(matchScore("", "Anything")).toBe(0);
    const many = { ...sources, people: Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, name: `Sam ${i}` })) };
    expect(searchAll("sam", many, member)).toHaveLength(SEARCH_LIMIT);
  });

  it("checks officer pages by their whole path", () => {
    expect(canOpenPage("/admin/seats", member)).toBe(false);
    expect(canOpenPage("/administer", member)).toBe(true);
    expect(canOpenPage("/events", member)).toBe(true);
  });
});
