import { describe, expect, it } from "vitest";
import { loadNeedsYouExtras, NEEDS_YOU_LIMIT, planNeedsYou, type NeedsYouFacts } from "@/lib/dashboard-needs-you";

const now = new Date("2026-12-26T18:00:00Z");
const inDays = (d: number) => new Date(now.getTime() + d * 86400000).toISOString();
const dayIn = (d: number) => inDays(d).slice(0, 10);

function facts(over: Partial<NeedsYouFacts> = {}): NeedsYouFacts {
  return {
    now,
    timeZone: "America/Chicago",
    actor: { userId: "u-treasurer", role: "treasurer" },
    reimbursements: [
      { id: "r1", amount: 42, status: "submitted", submitted_by: "u-member", submitted_by_name: "Sam Lee", description: "Pizza for rush", receipt_url: "org/r1.jpg", created_at: inDays(-3) },
      { id: "r2", amount: 80, status: "submitted", submitted_by: "u-treasurer", submitted_by_name: "Me", description: "My own", receipt_url: "org/r2.jpg", created_at: inDays(-5) },
    ],
    dues: { overduePeople: 4, overdueAmount: 600 },
    tasks: [
      { id: "t1", title: "Book the venue", due_date: dayIn(-1), assignee_name: null, assigned_to: null },
      { id: "t2", title: "Order shirts", due_date: dayIn(3), assignee_name: "Jo", assigned_to: "u-jo" },
      { id: "t3", title: "Plan retreat", due_date: dayIn(30), assignee_name: null, assigned_to: null },
    ],
    heldEvents: [
      { id: "e1", title: "Formal", starts_at: inDays(10), status: "draft", awaiting_risk_approval: true },
      { id: "e2", title: "Mixer", starts_at: inDays(5), status: "draft", awaiting_risk_approval: false },
      { id: "e3", title: "Spring social", starts_at: inDays(40), status: "draft", awaiting_risk_approval: false },
    ],
    formsIncomplete: 2,
    ...over,
  };
}
const kinds = (cards: ReturnType<typeof planNeedsYou>) => cards.map((c) => c.kind);
const can = (...perms: string[]) => (p: string) => perms.includes(p);

describe("what needs you", () => {
  it("gives a treasurer, a social chair and a risk manager three different homes", () => {
    const treasurer = planNeedsYou(facts(), can("manage_payments"));
    const social = planNeedsYou(facts({ actor: { userId: "u-social", role: "social_chair" } }), can("manage_events"));
    const risk = planNeedsYou(facts({ actor: { userId: "u-risk", role: "risk_manager" } }), can("manage_incidents"));
    expect(kinds(treasurer)).toEqual(["remind_overdue", "approve_reimbursement"]);
    expect(kinds(social)).toEqual(["finish_draft"]);
    expect(kinds(risk)).toEqual(["risk_hold"]);
  });

  it("never asks someone to approve their own reimbursement", () => {
    const cards = planNeedsYou(facts(), can("manage_payments"));
    expect(cards.filter((c) => c.kind === "approve_reimbursement").map((c) => (c as { reimbursementId: string }).reimbursementId)).toEqual(["r1"]);
  });

  it("asks only for an approval step this person's seat can give", () => {
    const cards = planNeedsYou(facts({ actor: { userId: "u-x", role: "social_chair" } }), can("manage_budget"));
    expect(kinds(cards)).not.toContain("approve_reimbursement");
  });

  it("offers dues reminders only to people who can see every charge", () => {
    expect(kinds(planNeedsYou(facts({ dues: null }), can("manage_payments")))).not.toContain("remind_overdue");
    expect(kinds(planNeedsYou(facts(), can("manage_budget")))).not.toContain("remind_overdue");
  });

  it("asks to assign only tasks with nobody on them that are late or due this week", () => {
    const cards = planNeedsYou(facts(), can("manage_tasks"));
    expect(cards).toEqual([expect.objectContaining({ kind: "assign_task", taskId: "t1", overdue: true })]);
  });

  it("counts a task due today as due, not late, all day in the chapter's zone", () => {
    // 11 PM in Chicago on Dec 25 is already Dec 26 in UTC.
    const lateEvening = new Date("2026-12-26T05:00:00Z");
    const cards = planNeedsYou(facts({ now: lateEvening, tasks: [{ id: "t9", title: "Lock up", due_date: "2026-12-25", assignee_name: null, assigned_to: null }] }), can("manage_tasks"));
    expect(cards).toEqual([expect.objectContaining({ taskId: "t9", overdue: false })]);
    const nextMorning = new Date("2026-12-26T15:00:00Z");
    const later = planNeedsYou(facts({ now: nextMorning, tasks: [{ id: "t9", title: "Lock up", due_date: "2026-12-25", assignee_name: null, assigned_to: null }] }), can("manage_tasks"));
    expect(later).toEqual([expect.objectContaining({ taskId: "t9", overdue: true })]);
  });

  it("leaves out drafts more than two weeks away and drafts held for risk", () => {
    const cards = planNeedsYou(facts(), can("manage_events"));
    expect(cards.map((c) => (c as { eventId?: string }).eventId)).toEqual(["e2"]);
  });

  it("shows at most five, most urgent first", () => {
    const many = facts({
      reimbursements: Array.from({ length: 8 }, (_, i) => ({ id: `r${i}`, amount: 10, status: "submitted", submitted_by: "u-m", receipt_url: "x", created_at: inDays(-i) })),
    });
    const cards = planNeedsYou(many, can("manage_payments", "manage_incidents", "manage_events", "manage_tasks", "manage_forms"));
    expect(cards).toHaveLength(NEEDS_YOU_LIMIT);
    expect(cards[0].kind).toBe("risk_hold");
  });

  it("shows nothing to an officer with nothing waiting", () => {
    expect(planNeedsYou(facts({ reimbursements: [], dues: { overduePeople: 0, overdueAmount: 0 }, tasks: [], heldEvents: [], formsIncomplete: 0 }), () => true)).toEqual([]);
  });
});

describe("loading what the cards need", () => {
  function db(failing: string[]) {
    return {
      from: (table: string) => {
        const answer = failing.includes(table) ? { data: null, error: { message: "timeout" } } : { data: [], error: null };
        const chain: Record<string, unknown> = {};
        for (const m of ["select", "eq", "gte", "or", "order"]) chain[m] = () => chain;
        chain.limit = async () => answer;
        return chain;
      },
    };
  }

  it("says when a read failed, so Home doesn't claim nothing is waiting", async () => {
    const all = () => true;
    expect((await loadNeedsYouExtras(db([]), "o1", now, all)).failed).toBe(false);
    expect((await loadNeedsYouExtras(db(["reimbursements"]), "o1", now, all)).failed).toBe(true);
    expect((await loadNeedsYouExtras(db(["events"]), "o1", now, all)).failed).toBe(true);
  });

  it("doesn't read what this person has no card for", async () => {
    const seen: string[] = [];
    const spy = { from: (t: string) => { seen.push(t); return db([]).from(t); } };
    await loadNeedsYouExtras(spy, "o1", now, () => false);
    expect(seen).toEqual([]);
  });
});
