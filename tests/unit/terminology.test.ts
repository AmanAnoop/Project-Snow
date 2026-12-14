import { describe, expect, it } from "vitest";
import { orgTerms, withoutOtherBondType } from "@/lib/terminology";

describe("orgTerms", () => {
  it("never calls a fraternity a sisterhood (or the reverse)", () => {
    expect(orgTerms("fraternity").bond).toBe("Brotherhood");
    expect(orgTerms("sorority").bond).toBe("Sisterhood");
    expect(orgTerms("general_org").orgNoun).toBe("Organization");
    expect(orgTerms(undefined).bond).toBe("Community");
  });
  it("drops the other bonding event type", () => {
    const types = [{ value: "brotherhood" }, { value: "sisterhood" }, { value: "mixer" }];
    expect(withoutOtherBondType(types, "fraternity").map((t) => t.value)).toEqual(["brotherhood", "mixer"]);
    expect(withoutOtherBondType(types, "sorority").map((t) => t.value)).toEqual(["sisterhood", "mixer"]);
  });
});
