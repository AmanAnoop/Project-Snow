import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildEventBlueprint } from "@/lib/event-blueprint";
import {
  RISK_TEMPLATES, checklistBlockers, checklistFor, itemBlocker, requiredApprovals, riskTier, type ChecklistItemState,
} from "@/lib/risk-model";

const mixer = { eventType: "mixer", alcohol: true, offCampus: true, expectedAttendance: 120 };

describe("Mixer, alcohol, 120 guests, off-campus", () => {
  const bp = buildEventBlueprint(mixer, "2026-04-18T02:00:00Z", { timeZone: "America/Chicago", todayKey: "2026-03-01" });

  it("is high tier and needs the President (and Advisor when there is one)", () => {
    expect(bp.tier).toBe("high");
    expect(requiredApprovals(bp.tier, true)).toEqual(["president", "advisor"]);
    expect(requiredApprovals(bp.tier, false)).toEqual(["president"]);
  });

  it("gets the right risk sections", () => {
    const sections = [...new Set(bp.checklist.map((i) => i.section))];
    expect(sections).toEqual(["base", "alcohol", "offsite", "large", "social"]);
    const monitors = bp.checklist.find((i) => i.key === "sober_monitors")!;
    expect(monitors).toMatchObject({ proof: "people", minPeople: 5 }); // 120 / 25 → 5
    expect(bp.checklist.find((i) => i.key === "third_party_vendor")?.proof).toBe("file");
  });

  it("gets tasks counted back from the event day, owned by positions", () => {
    const byKey = Object.fromEntries(bp.tasks.map((t) => [t.key, t]));
    // Event is Apr 17 at 9pm in Chicago.
    expect(byKey.vendor_contract).toMatchObject({ dueDate: "2026-04-03", position: "risk_manager" });
    expect(byKey.sober_monitors.dueDate).toBe("2026-04-12");
    expect(byKey.guest_list.dueDate).toBe("2026-04-15");
    expect(byKey.security.position).toBe("risk_manager");
    expect(byKey.venue_contract.position).toBe("treasurer");
  });

  it("gets a waiver and a guest list, and a budget with the alcohol, transport and security lines", () => {
    expect(bp.forms.map((f) => f.key)).toEqual(["event_waiver", "guest_list"]);
    const cats = bp.budget.map((b) => b.category);
    expect(cats).toEqual(expect.arrayContaining(["Licensed vendor / bartending", "Transportation", "Security", "Venue"]));
    expect(bp.budget.find((b) => b.category === "Licensed vendor / bartending")?.budgeted).toBe(490);
  });

  it("cannot be approved without proof", () => {
    const items: ChecklistItemState[] = bp.checklist.map((i) => ({
      label: i.label, required: i.required, proof: i.proof, min_people: i.minPeople, done: true,
    }));
    const blockers = checklistBlockers(items, ["president", "advisor"], []);
    expect(blockers).toContain("Licensed third-party vendor contract (upload proof)");
    expect(blockers).toContain("Sober monitors named (name 5)");
    expect(blockers).toContain("President approval");

    const proven = items.map((i) => ({
      ...i, proof_url: "doc.pdf", proof_note: "details", people: ["a", "b", "c", "d", "e"],
    }));
    expect(checklistBlockers(proven, ["president", "advisor"], ["president"])).toEqual(["Advisor approval"]);
    expect(checklistBlockers(proven, ["president", "advisor"], ["president", "advisor"])).toEqual([]);
  });
});

describe("risk model", () => {
  it("keeps a small dry chapter meeting low tier with the base section only", () => {
    const ctx = { eventType: "chapter_meeting", alcohol: false, offCampus: false, expectedAttendance: 40 };
    expect(riskTier(ctx)).toBe("low");
    expect(requiredApprovals("low", true)).toEqual(["risk_manager"]);
    expect([...new Set(checklistFor(ctx).map((i) => i.section))]).toEqual(["base"]);
  });

  it("never dates a task before today", () => {
    const bp = buildEventBlueprint(mixer, "2026-03-03T02:00:00Z", { timeZone: "America/Chicago", todayKey: "2026-03-01" });
    expect(bp.tasks.every((t) => t.dueDate >= "2026-03-01")).toBe(true);
  });

  it("optional items never block; checked items without required proof do", () => {
    expect(itemBlocker({ label: "x", required: false, proof: "file", min_people: 0, done: false })).toBeNull();
    expect(itemBlocker({ label: "x", required: true, proof: "none", min_people: 0, done: false })).toBe("x");
    expect(itemBlocker({ label: "x", required: true, proof: "note", min_people: 0, done: true, proof_note: "  " })).toBe("x (add details)");
  });

  it("matches the templates seeded by migration 079", () => {
    const sql = readFileSync("supabase/migrations/079_risk_templates_event_hub.sql", "utf8");
    for (const t of RISK_TEMPLATES) {
      for (const i of t.items) expect(sql, `${t.key}.${i.key}`).toContain(`('${t.key}', '${i.key}',`);
    }
  });
});
