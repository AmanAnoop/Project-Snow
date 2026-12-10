import { describe, expect, it } from "vitest";
import { campaignStatus, eventStatus } from "@/lib/status";

describe("derived statuses", () => {
  const now = new Date("2026-12-08T01:00:00Z"); // Dec 7, 7pm Chicago

  it("never calls a finished event upcoming, whatever was stored", () => {
    expect(eventStatus({ starts_at: "2026-11-01T18:00:00Z", ends_at: "2026-11-01T20:00:00Z", status: "upcoming" }, now)).toBe("past");
    expect(eventStatus({ starts_at: "2026-12-08T00:30:00Z", ends_at: null, status: "published" }, now)).toBe("live");
    expect(eventStatus({ starts_at: "2026-12-10T00:00:00Z", ends_at: null }, now)).toBe("upcoming");
    expect(eventStatus({ starts_at: "2026-11-01T18:00:00Z", ends_at: null, status: "cancelled" }, now)).toBe("cancelled");
  });

  it("ends a campaign after its end date even if still flagged active", () => {
    expect(campaignStatus({ end_date: "2026-10-26", is_active: true }, "America/Chicago", now)).toBe("ended");
    expect(campaignStatus({ end_date: "2026-12-07", is_active: true }, "America/Chicago", now)).toBe("active");
    expect(campaignStatus({ start_date: "2027-01-01", is_active: true }, "America/Chicago", now)).toBe("scheduled");
    expect(campaignStatus({ is_active: false }, "America/Chicago", now)).toBe("ended");
  });
});

import { nmeProgress } from "@/lib/nme-module-types";

describe("NME progress", () => {
  it("counts required modules only", () => {
    const modules = [
      ...Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, is_required: true })),
      { id: "o1", is_required: false },
      { id: "o2", is_required: false },
    ];
    expect(nmeProgress(modules, ["r0", "r1", "o1"])).toMatchObject({ done: 2, total: 6, percent: 33, label: "2 of 6 required modules" });
  });
});
