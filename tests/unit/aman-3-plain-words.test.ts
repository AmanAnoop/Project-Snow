import { describe, expect, it } from "vitest";
import { buildSidebarNavigation, PLAIN_LABELS } from "@/lib/sidebar-navigation";

const labels = (product: "greek" | "sports" | "club") =>
  buildSidebarNavigation(product, { hasGreekMembership: product === "greek" }).flatMap((s) => s.items.map((i) => i.label));

describe("plain words in the menu", () => {
  it("uses no jargon like PNM or CRM in any kind of organization", () => {
    for (const product of ["greek", "sports", "club"] as const) {
      for (const label of labels(product)) {
        expect(label, `${product}: ${label}`).not.toMatch(/\b(PNM|CRM|NME|ExecLink)\b/);
      }
    }
  });

  it("names Greek pages in plain words", () => {
    const greek = labels("greek");
    expect(greek).toEqual(expect.arrayContaining(["Recruitment", "Alumni", "Other chapters", "Chapter health", "Brand files", "Joint posts", "Points"]));
  });

  it("calls a team a team and a club a club", () => {
    expect(labels("sports")).toContain("Team health");
    expect(labels("club")).toContain("Club health");
    for (const label of [...labels("sports"), ...labels("club")]) expect(label).not.toMatch(/chapter/i);
  });

  it("only renames pages, never moves them", () => {
    const items = buildSidebarNavigation("greek", { hasGreekMembership: true }).flatMap((s) => s.items);
    for (const [href, label] of Object.entries(PLAIN_LABELS)) {
      expect(items.find((i) => i.href === href)?.label, href).toBe(label);
    }
  });
});
