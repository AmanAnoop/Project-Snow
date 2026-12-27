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

  // Checked by hand against each page's own gate, apart from OFFICER_PAGES:
  // a plain member gets a locked or empty page at each of these.
  const OFFICER_ONLY: Record<string, string[]> = {
    greek: ["/admin", "/reports", "/transition", "/health", "/finance", "/vendors", "/alumni", "/social-calendar", "/social-assets", "/social-collab", "/interchapter"],
    sports: ["/admin", "/reports", "/transition", "/health", "/finance", "/injuries", "/tryouts", "/coaches"],
    club: ["/admin", "/reports", "/transition", "/health", "/finance", "/club/membership"],
  };

  it("never shows a plain member or player an officer-only page, in any kind of organization", () => {
    for (const product of ["greek", "sports", "club"] as const) {
      const sections = buildSidebarNavigation(product, { hasGreekMembership: product === "greek" });
      const words = sections.flatMap((s) => s.items.map((i) => i.label)).flatMap((label) => [label, label.slice(0, 3)]);
      for (const word of words) {
        for (const result of searchAll(word, { ...sources, sections }, member)) {
          if (result.kind !== "page") continue;
          expect(OFFICER_ONLY[product].includes(result.href), `${product}: ${word} -> ${result.href}`).toBe(false);
        }
      }
    }
  });

  it("keeps members able to find pages that have a member part", () => {
    for (const word of ["Risk", "New Members", "Standards", "Recruit"]) {
      expect(searchAll(word, sources, member).some((r) => r.kind === "page"), word).toBe(true);
    }
  });

  it("leaves out payment actions while payments are switched off", () => {
    const labels = searchAll("dues", sources, roleCan("treasurer"), { stripe_payments: false }).map((r) => r.label);
    expect(labels).not.toContain("Remind unpaid members");
    expect(labels).not.toContain("New charge");
    expect(actionsFor(roleCan("treasurer"), { stripe_payments: false }).map((a) => a.label)).not.toContain("New charge");
  });

  it("shows officer pages to the officers who can open them", () => {
    expect(searchAll("admin", sources, roleCan("president")).map((r) => r.href)).toContain("/admin");
    expect(searchAll("alumni", sources, roleCan("president")).map((r) => r.href)).toContain("/alumni");
    expect(searchAll("alumni", sources, roleCan("treasurer")).map((r) => r.href)).not.toContain("/alumni");
  });

  it("runs actions only for people allowed to: remind unpaid is the treasurer's", () => {
    expect(searchAll("remind", sources, roleCan("treasurer"))[0]).toEqual(expect.objectContaining({ kind: "action", label: "Remind unpaid members", detail: "Opens Dues, where Remind is" }));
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
