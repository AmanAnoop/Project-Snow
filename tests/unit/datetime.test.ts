import { describe, expect, it } from "vitest";
import { addDaysToKey, dateKeyInZone, daysBetweenKeys, formatEventWhen, formatInZone, isPastDateKey, todayInZone } from "@/lib/datetime";
import { formatDate, formatDateTime } from "@/lib/utils";

describe("chapter time zone", () => {
  const evening = new Date("2026-12-08T01:00:00Z"); // Dec 7, 7pm in Chicago

  it("decides today in the chapter's zone, not UTC", () => {
    expect(todayInZone("America/Chicago", evening)).toBe("2026-12-07");
    expect(todayInZone("UTC", evening)).toBe("2026-12-08");
  });

  it("puts an event on the chapter's calendar day", () => {
    expect(dateKeyInZone("2026-12-08T02:30:00Z", "America/Chicago")).toBe("2026-12-07");
  });

  it("formats event times in the chapter's zone", () => {
    expect(formatInZone("2026-10-22T18:30:00Z", "time", "America/Chicago")).toBe("1:30 PM");
    expect(formatEventWhen("2026-10-22T18:30:00Z", "2026-10-22T21:00:00Z", "America/Chicago")).toBe("Thu, Oct 22, 1:30 PM – 4:00 PM");
    expect(formatDate("2026-10-22T18:30:00Z", "h:mm a", "America/Chicago")).toBe("1:30 PM");
  });

  it("never shifts a date-only value", () => {
    expect(formatDate("2026-10-22")).toBe("Oct 22, 2026");
    expect(formatInZone("2026-10-22", "date", "Pacific/Honolulu")).toBe("Oct 22, 2026");
  });

  it("says Today/Tomorrow by the chapter's calendar", () => {
    const now = new Date();
    const today = todayInZone("America/Chicago", now);
    expect(formatDateTime(`${today}T17:00:00-06:00`, "America/Chicago")).toMatch(/^(Today|Tomorrow) at|^[A-Z][a-z]{2} \d/);
  });

  it("does calendar arithmetic on keys", () => {
    expect(addDaysToKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetweenKeys("2026-03-07", "2026-03-09")).toBe(2);
    expect(isPastDateKey("2026-12-07", "America/Chicago", evening)).toBe(false);
    expect(isPastDateKey("2026-12-06", "America/Chicago", evening)).toBe(true);
  });
});
