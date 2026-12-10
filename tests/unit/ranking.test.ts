import { describe, expect, it } from "vitest";
import { competitionRanks, rankMap } from "@/lib/ranking";

describe("competitionRanks", () => {
  it("gives tied scores the same rank and skips the next places", () => {
    expect(competitionRanks([50, 40, 40, 30, 30, 30, 10], (n) => n)).toEqual([1, 2, 2, 4, 4, 4, 7]);
  });
  it("handles everyone tied and an empty list", () => {
    expect(competitionRanks([5, 5, 5], (n) => n)).toEqual([1, 1, 1]);
    expect(competitionRanks([], (n: number) => n)).toEqual([]);
  });
  it("builds a map by id", () => {
    const m = rankMap([{ id: "a", p: 3 }, { id: "b", p: 3 }, { id: "c", p: 1 }], (x) => x.id, (x) => x.p);
    expect([m.get("a"), m.get("b"), m.get("c")]).toEqual([1, 1, 3]);
  });
});
