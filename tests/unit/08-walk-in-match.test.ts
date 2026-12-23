import { describe, expect, it } from "vitest";
import { walkInMatches } from "@/app/(app)/events/[id]/checkin/walk-in-match";

const invites = [
  { id: "a", name: "Jake Smith" },
  { id: "b", name: "Jake Turner" },
  { id: "c", name: "Jacob Lee" },
  { id: "d", name: null },
  { id: "e", name: "" },
  { id: "f", name: "José Núñez" },
];

describe("walk-in matches at the door", () => {
  it("offers every Jake for a first name, instead of checking in the first one", () => {
    expect(walkInMatches("Jake", invites).map((m) => m.id)).toEqual(["a", "b"]);
  });

  it("puts the exact name first", () => {
    expect(walkInMatches("jake turner", invites).map((m) => m.id)[0]).toBe("b");
  });

  it("never matches a recruit with no saved name", () => {
    expect(walkInMatches("a", invites).some((m) => m.id === "d" || m.id === "e")).toBe(false);
    expect(walkInMatches("", invites)).toEqual([]);
    expect(walkInMatches("   ", invites)).toEqual([]);
  });

  it("ignores accents and case", () => {
    expect(walkInMatches("jose nunez", invites).map((m) => m.id)).toEqual(["f"]);
  });

  it("returns nothing for a stranger, so they are added as a guest", () => {
    expect(walkInMatches("Taylor Brooks", invites)).toEqual([]);
  });
});
