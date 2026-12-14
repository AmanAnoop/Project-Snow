import { describe, expect, it } from "vitest";
import { eventEndsAt, isCheckInOpen, isEventHappeningNow } from "@/lib/event-time";

const at = (iso: string) => new Date(iso);
const event = { starts_at: "2026-12-05T02:00:00Z", ends_at: "2026-12-05T04:00:00Z" };
const openEnded = { starts_at: "2026-12-05T02:00:00Z", ends_at: null };

describe("event timing", () => {
  it("uses the end time when there is one", () => {
    expect(eventEndsAt(event).toISOString()).toBe("2026-12-05T04:00:00.000Z");
  });

  it("assumes four hours when there is no end time", () => {
    expect(eventEndsAt(openEnded).toISOString()).toBe("2026-12-05T06:00:00.000Z");
  });

  it("is happening only between start and end", () => {
    expect(isEventHappeningNow(event, at("2026-12-05T01:59:00Z"))).toBe(false);
    expect(isEventHappeningNow(event, at("2026-12-05T02:00:00Z"))).toBe(true);
    expect(isEventHappeningNow(event, at("2026-12-05T03:59:00Z"))).toBe(true);
    expect(isEventHappeningNow(event, at("2026-12-05T04:00:00Z"))).toBe(false);
  });

  it("opens check-in an hour before the start and closes it at the end", () => {
    expect(isCheckInOpen(event, at("2026-12-05T00:59:00Z"))).toBe(false);
    expect(isCheckInOpen(event, at("2026-12-05T01:00:00Z"))).toBe(true);
    expect(isCheckInOpen(event, at("2026-12-05T03:30:00Z"))).toBe(true);
    expect(isCheckInOpen(event, at("2026-12-05T04:00:00Z"))).toBe(false);
  });

  it("keeps check-in open through an open-ended event", () => {
    expect(isCheckInOpen(openEnded, at("2026-12-05T05:30:00Z"))).toBe(true);
    expect(isCheckInOpen(openEnded, at("2026-12-05T06:00:00Z"))).toBe(false);
  });
});
