import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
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

describe("plain words on the pages", () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : f.name.endsWith(".tsx") ? [join(dir, f.name)] : []));
  // Said once with its meaning, so someone who hears the word from another chapter knows it.
  const EXPLAINED = /potential new members(,| \()/i;

  it("say recruit, and use PNM only where it is explained", () => {
    const found = [...files("app/(app)"), ...files("components")].flatMap((file) =>
      readFileSync(file, "utf8").split("\n").flatMap((line, i) =>
        /\bPNMs?\b|\bCRM\b/.test(line) && !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line) && !EXPLAINED.test(line) ? [`${file}:${i + 1} ${line.trim().slice(0, 100)}`] : []));
    expect(found).toEqual([]);
  });
});
