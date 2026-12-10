import { describe, expect, it } from "vitest";
import { canDebrief, eventPhase } from "@/lib/event-phase";

const start = "2026-04-18T02:00:00Z"; // 9pm Chicago, Apr 17
describe("eventPhase", () => {
  it("moves from before to day-of to after", () => {
    expect(eventPhase(start, null, new Date("2026-04-17T18:00:00Z"))).toBe("before");
    expect(eventPhase(start, null, new Date("2026-04-17T21:00:00Z"))).toBe("day_of");
    expect(eventPhase(start, null, new Date("2026-04-18T11:00:00Z"))).toBe("day_of"); // 4h event + 6h
    expect(eventPhase(start, null, new Date("2026-04-18T13:00:00Z"))).toBe("after");
    expect(eventPhase(start, "2026-04-18T08:00:00Z", new Date("2026-04-18T13:00:00Z"))).toBe("day_of");
  });
  it("allows a debrief once the event has started", () => {
    expect(canDebrief(start, new Date("2026-04-18T01:59:00Z"))).toBe(false);
    expect(canDebrief(start, new Date("2026-04-18T02:00:00Z"))).toBe(true);
  });
});
