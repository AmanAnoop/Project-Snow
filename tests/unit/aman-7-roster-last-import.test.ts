import { describe, expect, it } from "vitest";
import { clearLastImport, describeImport, readLastImport, saveLastImport } from "@/components/roster/last-import";

function memory() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), data };
}

describe("an officer's last roster import on this device", () => {
  const now = new Date("2026-12-26T18:00:00Z");
  const made = { batchId: "batch-1", at: now.toISOString(), added: 12 };

  it("is remembered per officer and per chapter, so undo is still offered later", () => {
    const s = memory();
    saveLastImport("ana", "o1", made, s);
    expect(readLastImport("ana", "o1", now, s)).toEqual(made);
    expect(readLastImport("ana", "o2", now, s)).toBeNull();
  });

  it("keeps two officers on one device apart", () => {
    const s = memory();
    saveLastImport("ana", "o1", made, s);
    expect(readLastImport("ben", "o1", now, s)).toBeNull();
    saveLastImport("ben", "o1", { ...made, batchId: "batch-2" }, s);
    expect(readLastImport("ana", "o1", now, s)?.batchId).toBe("batch-1");
    clearLastImport("ben", "o1", "batch-2", s);
    expect(readLastImport("ben", "o1", now, s)).toBeNull();
    expect(readLastImport("ana", "o1", now, s)?.batchId).toBe("batch-1");
  });

  it("is forgotten after 7 days, when the server no longer allows an undo", () => {
    const s = memory();
    saveLastImport("ana", "o1", made, s);
    expect(readLastImport("ana", "o1", new Date("2027-01-02T17:00:00Z"), s)?.batchId).toBe("batch-1");
    expect(readLastImport("ana", "o1", new Date("2027-01-02T19:00:00Z"), s)).toBeNull();
    expect(s.data.size).toBe(0);
  });

  it("is forgotten once undone, but a newer import stays", () => {
    const s = memory();
    const recent = { ...made, at: new Date().toISOString() };
    saveLastImport("ana", "o1", { ...recent, batchId: "batch-2" }, s);
    clearLastImport("ana", "o1", "batch-1", s);
    expect(readLastImport("ana", "o1", new Date(), s)?.batchId).toBe("batch-2");
    clearLastImport("ana", "o1", "batch-2", s);
    expect(readLastImport("ana", "o1", new Date(), s)).toBeNull();
  });

  it("ignores anything broken in storage", () => {
    const s = memory();
    for (const bad of ["not json", JSON.stringify({ batchId: "batch-1", at: now.toISOString() }), "null"]) {
      s.setItem("touse.roster.lastImport.ana.o1", bad);
      expect(readLastImport("ana", "o1", now, s)).toBeNull();
    }
    expect(readLastImport("ana", "o1", now, null)).toBeNull();
  });

  it("is named by when it was made and how many people it added", () => {
    expect(describeImport(made, "America/Chicago")).toMatch(/^Your import from Dec 26, 12:00\sPM added 12 people\./);
    expect(describeImport({ ...made, added: 1 }, "America/Chicago")).toContain("added 1 person.");
  });
});
