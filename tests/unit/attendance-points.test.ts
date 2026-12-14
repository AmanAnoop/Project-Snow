import { describe, expect, it } from "vitest";
import { DEFAULT_POINT_RULES, mergeRulesWithCatalog, normalizePointRule, slugifyEventType } from "@/lib/attendance-points";

describe("normalizePointRule", () => {
  it("clamps points to 0..100", () => {
    expect(normalizePointRule({ event_type: "x", points: 500 })?.points).toBe(100);
    expect(normalizePointRule({ event_type: "x", points: -5 })?.points).toBe(0);
  });

  it("treats non-numeric points as zero", () => {
    expect(normalizePointRule({ event_type: "x", points: "abc" as unknown as number })?.points).toBe(0);
  });

  it("truncates fractional points instead of rounding up", () => {
    expect(normalizePointRule({ event_type: "x", points: 2.9 })?.points).toBe(2);
  });

  it("derives the event type from the label", () => {
    expect(normalizePointRule({ label: "Study Tables!", points: 1 })).toMatchObject({ event_type: "study_tables", label: "Study Tables!" });
  });

  it("rejects a rule with neither type nor label", () => {
    expect(normalizePointRule({ points: 3 })).toBeNull();
  });
});

describe("slugifyEventType", () => {
  it("produces a stable lowercase slug", () => {
    expect(slugifyEventType("  Chapter Meeting #2 ")).toBe("chapter_meeting_2");
  });
  it("caps the length at 48", () => {
    expect(slugifyEventType("a".repeat(80))).toHaveLength(48);
  });
});

describe("mergeRulesWithCatalog", () => {
  it("keeps saved rules and fills gaps with defaults", () => {
    const merged = mergeRulesWithCatalog(
      [{ event_type: "philanthropy", points: 7, label: "Philanthropy" }],
      [
        { value: "philanthropy", label: "Philanthropy" },
        { value: "chapter_meeting", label: "Chapter meeting" },
        { value: "mixer", label: "Mixer" },
      ],
    );
    const byType = Object.fromEntries(merged.map((r) => [r.event_type, r.points]));
    expect(byType.philanthropy).toBe(7);
    expect(byType.chapter_meeting).toBe(DEFAULT_POINT_RULES.find((r) => r.event_type === "chapter_meeting")!.points);
    expect(byType.mixer).toBe(0);
  });
});
