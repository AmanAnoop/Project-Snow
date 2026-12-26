import { describe, expect, it } from "vitest";
import { formatQuickWhen, parseQuickWhen, quickEnd, quickWhenChips, usualTiming, wallTimeToIso } from "@/lib/event-quick-time";

const CHI = "America/Chicago";
// Wednesday, January 13, 2027, 10:00 AM in Chicago (16:00 UTC).
const WED_MORNING = new Date("2027-01-13T16:00:00Z");

describe("quick times", () => {
  it("turns a wall time in the chapter's zone into the right moment", () => {
    expect(wallTimeToIso("2027-01-15", 21, 0, CHI)).toBe("2027-01-16T03:00:00.000Z");
    expect(wallTimeToIso("2027-07-15", 21, 0, CHI)).toBe("2027-07-16T02:00:00.000Z");
    expect(wallTimeToIso("2027-01-15", 21, 0, "America/Los_Angeles")).toBe("2027-01-16T05:00:00.000Z");
    // The day clocks go forward in Chicago (March 14, 2027).
    expect(wallTimeToIso("2027-03-14", 21, 0, CHI)).toBe("2027-03-15T02:00:00.000Z");
  });

  it.each([
    ["Fri 9 PM", "2027-01-16T03:00:00.000Z"],
    ["friday 9pm", "2027-01-16T03:00:00.000Z"],
    ["Fri 9", "2027-01-16T03:00:00.000Z"],
    ["sat 10:30 pm", "2027-01-17T04:30:00.000Z"],
    ["tonight 9", "2027-01-14T03:00:00.000Z"],
    ["tonight", "2027-01-14T03:00:00.000Z"],
    ["fri 9 p.m.", "2027-01-16T03:00:00.000Z"],
    ["fri", "2027-01-16T03:00:00.000Z"],
    ["tomorrow 8 pm", "2027-01-15T02:00:00.000Z"],
    ["1/15 7pm", "2027-01-16T01:00:00.000Z"],
    ["Jan 15 7:30pm", "2027-01-16T01:30:00.000Z"],
    ["Sat 11 am", "2027-01-16T17:00:00.000Z"],
    ["Fri 21:00", "2027-01-16T03:00:00.000Z"],
  ])("reads %j", (text, iso) => {
    expect(parseQuickWhen(text, CHI, WED_MORNING)).toBe(iso);
  });

  it("reads a bare hour by the usual time for the kind of event", () => {
    expect(parseQuickWhen("sat 11", CHI, WED_MORNING, 11)).toBe("2027-01-16T17:00:00.000Z"); // tailgate: 11 AM
    expect(parseQuickWhen("sat 11", CHI, WED_MORNING, 21)).toBe("2027-01-17T05:00:00.000Z"); // party: 11 PM
    expect(parseQuickWhen("sat 10", CHI, WED_MORNING, 12)).toBe("2027-01-16T16:00:00.000Z"); // philanthropy: 10 AM
    expect(parseQuickWhen("sat", CHI, WED_MORNING, 12)).toBe("2027-01-16T18:00:00.000Z");
  });

  it("means next week when today's time has passed", () => {
    // Wednesday 10 PM: "Wed 9 PM" is next Wednesday.
    const wedNight = new Date("2027-01-14T04:00:00Z");
    expect(parseQuickWhen("Wed 9 PM", CHI, wedNight)).toBe("2027-01-21T03:00:00.000Z");
    // "1/10" already passed this year, so next year.
    expect(parseQuickWhen("1/10 7pm", CHI, WED_MORNING)).toBe("2028-01-11T01:00:00.000Z");
  });

  it("refuses what it can't read, and times already gone", () => {
    // Wednesday 10 PM: tonight has passed.
    expect(parseQuickWhen("tonight", CHI, new Date("2027-01-14T04:00:00Z"))).toBeNull();
    for (const bad of ["", "soon", "13pm", "2/30 7pm", "13/1 7pm", "today 8am", "Fri 25:00"]) {
      expect(parseQuickWhen(bad, CHI, WED_MORNING)).toBeNull();
    }
  });

  it("offers four one-tap times ahead, soonest first, at the usual hour", () => {
    const chips = quickWhenChips(CHI, 21, 0, WED_MORNING);
    expect(chips.map((c) => c.label)).toEqual(["Tonight 9 PM", "Tomorrow 9 PM", "Fri 9 PM", "Sat 9 PM"]);
    expect(chips[2].startsAt).toBe("2027-01-16T03:00:00.000Z");
    // Late Wednesday night: tonight has passed.
    const late = quickWhenChips(CHI, 21, 0, new Date("2027-01-14T04:00:00Z"));
    expect(late[0].label).toBe("Tomorrow 9 PM");
    expect(late).toHaveLength(4);
    expect(quickWhenChips(CHI, 11, 0, WED_MORNING)[0].label).toBe("Today 11 AM");
    // On a Thursday, the next Thursday is labelled as next week's.
    const thursday = quickWhenChips(CHI, 19, 0, new Date("2027-01-14T16:00:00Z"));
    expect(thursday.map((c) => c.label)).toEqual(["Tonight 7 PM", "Tomorrow 7 PM", "Sat 7 PM", "Next Thu 7 PM"]);
  });

  it("fills in the end from the kind of event", () => {
    expect(usualTiming("mixer")).toEqual({ hour: 21, minutes: 180 });
    expect(quickEnd("2027-01-16T03:00:00.000Z", "mixer")).toBe("2027-01-16T06:00:00.000Z");
    expect(quickEnd("2027-01-16T01:00:00.000Z", "chapter_meeting")).toBe("2027-01-16T02:00:00.000Z");
  });

  it("says the time the way a person reads it, in the chapter's zone", () => {
    expect(formatQuickWhen("2027-01-16T03:00:00.000Z", CHI)).toBe("Fri, Jan 15, 9 PM");
    expect(formatQuickWhen("2027-01-16T03:30:00.000Z", CHI)).toBe("Fri, Jan 15, 9:30 PM");
  });
});
