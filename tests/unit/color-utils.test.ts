import { describe, expect, it } from "vitest";
import { relativeLuminance, visibleBrandColor } from "@/lib/color-utils";

const DARK = "#0C0C10";
const LIGHT = "#FCFCFB";

function contrast(a: string, b: string) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe("visibleBrandColor", () => {
  it("leaves a color alone when it already stands out", () => {
    expect(visibleBrandColor("#1FA35A", DARK)).toBe("#1fa35a");
    expect(visibleBrandColor("#500000", LIGHT, 1.5)).toBe("#500000");
  });

  it("lightens a near-black chapter color on the dark theme", () => {
    const out = visibleBrandColor("#0A0A0A", DARK);
    expect(out).not.toBe("#0a0a0a");
    expect(contrast(out, DARK)).toBeGreaterThanOrEqual(2);
  });

  it("lightens dark maroon on the dark theme but keeps it red", () => {
    const out = visibleBrandColor("#500000", DARK);
    expect(contrast(out, DARK)).toBeGreaterThanOrEqual(2);
    const r = parseInt(out.slice(1, 3), 16);
    const g = parseInt(out.slice(3, 5), 16);
    expect(r).toBeGreaterThan(g * 2);
  });

  it("darkens white on the light theme", () => {
    const out = visibleBrandColor("#FFFFFF", LIGHT, 1.5);
    expect(contrast(out, LIGHT)).toBeGreaterThanOrEqual(1.5);
  });

  it("falls back to the default for a malformed value", () => {
    expect(visibleBrandColor("not-a-color", LIGHT, 1.5)).toBe("#500000");
  });
});
