import { describe, expect, it } from "vitest";
import { MAX_WEEKLY_REPEATS, weeklyOccurrences } from "@/lib/event-time";

describe("weekly repeating events", () => {
  it("keeps a 7 PM Chicago meeting at 7 PM across the March clock change", () => {
    // 7 PM CST on Mar 1, 2027 is 01:00 UTC on Mar 2; clocks change on Mar 14.
    const times = weeklyOccurrences("2027-03-02T01:00:00.000Z", "2027-03-02T02:30:00.000Z", 3, "America/Chicago");
    expect(times.map((t) => t.starts_at)).toEqual([
      "2027-03-02T01:00:00.000Z",
      "2027-03-09T01:00:00.000Z",
      "2027-03-16T00:00:00.000Z", // 7 PM CDT
    ]);
    expect(times[2].ends_at).toBe("2027-03-16T01:30:00.000Z");
  });

  it("keeps the time across the November change too", () => {
    const times = weeklyOccurrences("2026-10-27T00:00:00.000Z", null, 2, "America/Chicago");
    expect(times).toEqual([
      { starts_at: "2026-10-27T00:00:00.000Z", ends_at: null },
      { starts_at: "2026-11-03T01:00:00.000Z", ends_at: null },
    ]);
  });

  it("never makes more than the limit, and always makes the first", () => {
    expect(weeklyOccurrences("2027-01-05T01:00:00.000Z", null, 500, "America/Chicago")).toHaveLength(MAX_WEEKLY_REPEATS);
    expect(weeklyOccurrences("2027-01-05T01:00:00.000Z", null, 0, "America/Chicago")).toHaveLength(1);
  });
});
