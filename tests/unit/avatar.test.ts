import { describe, expect, it } from "vitest";
import { avatarHue, avatarInitials } from "@/lib/avatar";

describe("avatar helpers", () => {
  it("gives the same person the same color every time", () => {
    expect(avatarHue("Jake Morrison")).toBe(avatarHue("Jake Morrison"));
    expect(avatarHue("Jake Morrison")).not.toBe(avatarHue("Mason Reyes"));
    const h = avatarHue("Anyone At All");
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThan(360);
  });

  it("builds initials from messy names", () => {
    expect(avatarInitials("Jake Morrison")).toBe("JM");
    expect(avatarInitials("  cole   barrett jr ")).toBe("CB");
    expect(avatarInitials("Prince")).toBe("P");
    expect(avatarInitials("")).toBe("?");
    expect(avatarInitials("Talan (Demo President)")).toBe("T");
    expect(avatarInitials("Zoë Álvarez")).toBe("ZÁ");
  });
});
