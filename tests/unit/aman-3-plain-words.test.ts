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
    expect(greek).toEqual(expect.arrayContaining(["Recruitment", "Alumni", "Other chapters", "Chapter health", "Brand files", "Points"]));
  });

  it("only renames pages, never moves them", () => {
    for (const href of Object.keys(PLAIN_LABELS)) expect(href.startsWith("/")).toBe(true);
    const items = buildSidebarNavigation("greek", { hasGreekMembership: true }).flatMap((s) => s.items);
    expect(items.find((i) => i.label === "Recruitment")?.href).toBe("/pnm");
  });
});
