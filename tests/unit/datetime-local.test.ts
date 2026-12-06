import { describe, expect, it } from "vitest";
import { isoToLocalInput, localInputToIso } from "@/lib/datetime-local";

describe("datetime-local conversion", () => {
  it("round-trips without shifting the time", () => {
    const local = "2026-10-15T19:00";
    const iso = localInputToIso(local);
    expect(iso).not.toBeNull();
    expect(isoToLocalInput(iso)).toBe(local);
    // Saving the prefilled value again must give the same instant.
    expect(localInputToIso(isoToLocalInput(iso))).toBe(iso);
  });

  it("returns null or empty for missing and invalid values", () => {
    expect(localInputToIso("")).toBeNull();
    expect(localInputToIso("not a date")).toBeNull();
    expect(isoToLocalInput(null)).toBe("");
    expect(isoToLocalInput("garbage")).toBe("");
  });
});
