import { describe, expect, it } from "vitest";
import { clearLastImport, readLastImport, saveLastImport } from "@/components/roster/last-import";

function memory() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), data };
}

describe("last roster import on this device", () => {
  const now = new Date("2026-12-26T18:00:00Z");

  it("remembers the last import per chapter so undo is still offered later", () => {
    const s = memory();
    saveLastImport("o1", "batch-1", now, s);
    expect(readLastImport("o1", now, s)).toBe("batch-1");
    expect(readLastImport("o2", now, s)).toBeNull();
  });

  it("forgets it after 7 days, when the server no longer allows an undo", () => {
    const s = memory();
    saveLastImport("o1", "batch-1", now, s);
    expect(readLastImport("o1", new Date("2027-01-02T17:00:00Z"), s)).toBe("batch-1");
    expect(readLastImport("o1", new Date("2027-01-02T19:00:00Z"), s)).toBeNull();
    expect(s.data.size).toBe(0);
  });

  it("forgets it once undone, and ignores anything broken in storage", () => {
    const s = memory();
    saveLastImport("o1", "batch-1", now, s);
    clearLastImport("o1", s);
    expect(readLastImport("o1", now, s)).toBeNull();
    s.setItem("touse.roster.lastImport.o1", "not json");
    expect(readLastImport("o1", now, s)).toBeNull();
    expect(readLastImport("o1", now, null)).toBeNull();
  });
});
