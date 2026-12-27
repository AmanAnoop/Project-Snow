import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : f.name.endsWith(".tsx") ? [join(dir, f.name)] : []));
const screens = [...files("app"), ...files("components")].filter((f) => !f.startsWith("components/ui/"));
const using = (pattern: RegExp) => screens.filter((f) => pattern.test(readFileSync(f, "utf8")));

it("every list of choices is the shared one (#257)", () => {
  expect(using(/<select\b/)).toEqual([]);
});
it("every date and time box is the shared one", () => {
  expect(using(/<input\b[^>]*type="(date|datetime-local|time)"/)).toEqual([]);
});
