// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { EventHeroActions } from "@/components/events/event-hero-actions";

afterEach(cleanup);

describe("event screens at phone size (#284)", () => {
  it("makes the check-in and share buttons on an event 44px to tap", () => {
    render(<EventHeroActions eventId="e1" eventTitle="Formal" />);
    for (const name of ["Open check-in", "Share event"]) {
      const cls = (screen.getByLabelText(name) as HTMLElement).className;
      expect(cls).toContain("h-11");
      expect(cls).toContain("w-11");
    }
  });

  it("leaves no h-8 or h-9 controls and no text under 11px in these event files", () => {
    const files = [
      "components/events/event-day-of.tsx",
      "app/(app)/events/[id]/page.tsx",
      "app/(app)/events/page.tsx",
      "components/events/event-media-gallery.tsx",
      "components/events/events-calendar-grid.tsx",
      "components/events/event-hub.tsx",
    ];
    for (const f of files) {
      // Loading placeholders aren't controls.
      const src = readFileSync(f, "utf8").split("\n").filter((l) => !l.includes("<Skeleton")).join("\n");
      expect(src, f).not.toMatch(/text-\[(9|10)px\]/);
      expect(src, f).not.toMatch(/(?:^|[\s"`])(?:min-)?h-(8|9)\b/);
      expect(src, f).not.toMatch(/\bpy-1 text-xs\b/);
    }
  });

  it("lets the event budget table scroll sideways on its own instead of being cut off", () => {
    const src = readFileSync("components/events/event-hub.tsx", "utf8");
    const tables = src.match(/<table className="ds-table">/g) ?? [];
    const wrapped = src.match(/<div className="ds-table-wrap">\s*<table className="ds-table">/g) ?? [];
    expect(tables.length).toBeGreaterThan(0);
    expect(wrapped.length).toBe(tables.length);
  });
});
