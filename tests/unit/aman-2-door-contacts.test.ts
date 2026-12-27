import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

/** Every place that reads something for a person working the door. */
const DOOR = [
  "app/(app)/events/[id]/checkin/page.tsx", "app/api/events/[id]/checkin/route.ts", "app/api/events/[id]/attendance-export/route.ts",
  "app/api/events/checkin/scan/route.ts", "app/api/events/checkin/door-check-in.ts",
];

it("nothing the door asks for has a phone, an email, or every column (#232)", () => {
  const asked = DOOR.flatMap((file) => [...readFileSync(file, "utf8").matchAll(/\.select\(\s*["'`]([^"'`]*)["'`]/g)].map((m) => [file, m[1]]));
  expect(asked.length).toBeGreaterThan(8);
  expect(asked.filter(([, columns]) => /\*|phone|email/.test(columns))).toEqual([]);
});
