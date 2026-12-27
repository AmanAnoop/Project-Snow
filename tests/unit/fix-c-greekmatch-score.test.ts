import { describe, expect, it } from "vitest";
import { rankGreekMatchCandidates, scoreGreekMatch, type GreekMatchProfile } from "@/lib/greekmatch-scorer";

const person = (patch: Partial<GreekMatchProfile> = {}): GreekMatchProfile =>
  ({ user_id: "u", interests: ["golf", "chess"], major: "Biology", graduation_year: 2028, gender: "woman", ...patch });

describe("GreekMatch score", () => {
  it.each(["woman", "man", "nonbinary", null])("is the same whatever the other person's gender (%s)", (gender) => {
    expect(scoreGreekMatch(person(), person({ gender })).score).toBe(90);
  });

  it("orders people by what they share, not by gender", () => {
    const ranked = rankGreekMatchCandidates(person(), [
      person({ user_id: "same-gender", interests: ["golf"] }),
      person({ user_id: "more-in-common", gender: "man" }),
    ]);
    expect(ranked.map((r) => r.user_id)).toEqual(["more-in-common", "same-gender"]);
  });
});
