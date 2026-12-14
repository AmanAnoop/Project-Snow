import { describe, expect, it } from "vitest";
import { normalizePhone } from "@/lib/phone";

describe("normalizePhone", () => {
  it("normalises common US formats to the same E.164 number", () => {
    for (const p of ["5551234567", "(555) 123-4567", "555-123-4567", "1 555 123 4567", "+1 (555) 123-4567"]) {
      expect(normalizePhone(p)).toBe("+15551234567");
    }
  });
  it("keeps an international number", () => {
    expect(normalizePhone("+44 20 7946 0958")).toBe("+442079460958");
  });
  it("rejects things that are not phone numbers", () => {
    expect(normalizePhone("")).toBeNull();
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone(null)).toBeNull();
  });
});
