import { describe, expect, it } from "vitest";
import { compatibility, suggestPairs } from "@/lib/recruitment-big-little";

const person = (id: string, membership_status = "active", more: Record<string, unknown> = {}) =>
  ({ id, full_name: id.toUpperCase(), membership_status, ...more });
const fresh = (id: string, more: Record<string, unknown> = {}) => person(id, "new_member", more);
const pairs = (r: ReturnType<typeof suggestPairs>) => r.suggestions.map((s) => `${s.big.id}>${s.little.id}`);

describe("why a pair was suggested", () => {
  it("names everything that counted", () => {
    const a = person("a", "active", { interests: ["Golf", "Chess"], major: "Biology", hometown: "Austin", class_year: "2028" });
    const b = fresh("b", { interests: ["chess"], major: "biology", hometown: "austin", class_year: "2028" });
    expect(compatibility(a, b)).toEqual({ score: 43, reasons: ["Shared interests: Chess", "Same major: Biology", "Same hometown: Austin", "Same class year: 2028"] });
  });

  it("claims nothing when nothing is filled in", () => {
    expect(compatibility(person("a"), fresh("b"))).toEqual({ score: 0, reasons: ["Nothing in common on their profiles yet"] });
  });
});

describe("uneven groups", () => {
  it("uses each big once and says who is left without one", () => {
    const r = suggestPairs([person("a"), fresh("x"), fresh("y"), fresh("z")], []);
    expect(pairs(r)).toEqual(["a>x"]);
    expect(r.without.map((m) => m.id)).toEqual(["y", "z"]);
  });

  it("gives the better match first, and leaves spare bigs alone", () => {
    const r = suggestPairs([person("a"), person("b", "active", { major: "Math" }), person("c"), fresh("x", { major: "Math" })], []);
    expect(pairs(r)).toEqual(["b>x"]);
    expect(r.without).toEqual([]);
  });

  it("with no new members, gives nobody both roles: three make one pair and one left over", () => {
    const r = suggestPairs([person("a"), person("b"), person("c")], []);
    expect(r.suggestions).toHaveLength(1);
    const paired = [r.suggestions[0].big.id, r.suggestions[0].little.id];
    expect(r.without.map((m) => m.id)).toEqual(["a", "b", "c"].filter((id) => !paired.includes(id)));
  });

  it("never pairs two new members while there are any", () => {
    expect(pairs(suggestPairs([fresh("x"), fresh("y")], []))).toEqual([]);
  });
});

describe("after matching", () => {
  it("suggests nobody who already has a big", () => {
    const r = suggestPairs([person("a"), person("b"), fresh("x"), fresh("y")], [{ big_id: "a", little_id: "x" }]);
    expect(pairs(r)).toEqual(["b>y"]);
  });

  it("suggests again for someone whose big has left", () => {
    // The roster no longer lists "gone", so that pair no longer counts.
    const r = suggestPairs([person("a"), fresh("x")], [{ big_id: "gone", little_id: "x" }]);
    expect(pairs(r)).toEqual(["a>x"]);
  });

  it("never makes someone the little of their own little, with no new members", () => {
    const r = suggestPairs([person("a"), person("b")], [{ big_id: "a", little_id: "b" }]);
    expect(pairs(r)).toEqual([]);
  });

  it("does not suggest a circle among its own suggestions", () => {
    const r = suggestPairs([person("a"), person("b")], []);
    expect(pairs(r)).toHaveLength(1);
  });
});
