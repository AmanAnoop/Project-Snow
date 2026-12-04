import { describe, expect, it } from "vitest";
import { hourInTimeZone, isWithinQuietHours } from "@/lib/quiet-hours";

// 2026-07-15 is in daylight time: New York is UTC-4, Los Angeles UTC-7.
const utc = (h: number, m = 0) => new Date(Date.UTC(2026, 6, 15, h, m));

describe("quiet hours", () => {
  it("reads the hour in the named zone, not the server's", () => {
    expect(hourInTimeZone(utc(3), "America/Los_Angeles")).toBe(20);
    expect(hourInTimeZone(utc(4), "America/New_York")).toBe(0);
  });

  it("blocks a 10pm Pacific send even though it is morning in UTC", () => {
    expect(isWithinQuietHours(utc(5), "America/Los_Angeles")).toBe(true); // 10pm PDT
  });

  it("allows an 8pm Pacific send for a Pacific chapter", () => {
    expect(isWithinQuietHours(utc(3), "America/Los_Angeles")).toBe(false);
  });

  it("starts at 9pm and ends at 9am local", () => {
    expect(isWithinQuietHours(utc(0, 59), "America/New_York")).toBe(false); // 8:59pm
    expect(isWithinQuietHours(utc(1), "America/New_York")).toBe(true); // 9:00pm
    expect(isWithinQuietHours(utc(12, 59), "America/New_York")).toBe(true); // 8:59am
    expect(isWithinQuietHours(utc(13), "America/New_York")).toBe(false); // 9:00am
  });

  it("without a zone, only allows hours that are daytime on both coasts", () => {
    expect(isWithinQuietHours(utc(14))).toBe(true); // 10am ET but 7am PT
    expect(isWithinQuietHours(utc(18))).toBe(false); // 2pm ET, 11am PT
    expect(isWithinQuietHours(utc(2))).toBe(true); // 10pm ET, 7pm PT
  });

  it("falls back to the cautious check for an unknown zone name", () => {
    expect(isWithinQuietHours(utc(14), "Not/AZone")).toBe(true);
  });
});
