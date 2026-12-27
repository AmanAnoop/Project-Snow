import { beforeEach, expect, it, vi } from "vitest";
import { createMoneyDb, moneyClient, newId, ORG, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

let db: MoneyDb;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => moneyClient(db), createServiceClient: async () => moneyClient(db) }));
import { GET as handoff } from "@/app/api/payments/handoff/route";
import { GET as plans } from "@/app/api/payments/plans/route";
import { buildInstallmentSchedule } from "@/lib/payment-plan";
import { installmentsOf } from "@/lib/payments/installments";

const get = () => new Request(`https://t.test/api?org_id=${ORG}`);
const schedule = buildInstallmentSchedule(100, 3, "2027-01-31");

beforeEach(() => {
  db = createMoneyDb();
  seedReadyChapter(db);
  db.userId = "u-treasurer";
  const payments = { org_id: ORG, member_id: "p1", amount: 100, paid_amount: 0, status: "pending" };
  // The records come back in any order, and amounts as text. The old packed field says something else, to prove it isn't read.
  rows(db, "payment_plans").push({
    id: newId(), payment_id: "x", installments: 3, installment_amount: 33.33, created_at: "2027-01-01", payments, "payments.org_id": ORG,
    schedule: [{ installment: 1, due_date: "1999-01-01", amount: 1, status: "pending" }],
    payment_plan_installments: [schedule[2], schedule[0], schedule[1]].map((i) => ({ ...i, amount: String(i.amount) })),
  });
});

it("the plans page gets each plan's installments from their own records, in order", async () => {
  const [plan] = await (await plans(get())).json();
  expect(plan.schedule).toEqual(schedule);
  expect(plan.schedule.reduce((cents: number, i: { amount: number }) => cents + Math.round(i.amount * 100), 0)).toBe(10_000);
  expect(plan).not.toHaveProperty("payment_plan_installments");
});

it("the handoff page shows the last due date from the records", async () => {
  expect((await (await handoff(get())).json()).plans[0]).toMatchObject({ installments: 3, left: 100, lastDueDate: "2027-03-31" });
});

it("a plan without installments has an empty schedule", () => {
  expect(installmentsOf({})).toEqual([]);
  expect(installmentsOf({ payment_plan_installments: null })).toEqual([]);
});
