/**
 * In-memory stand-in for the Supabase clients, used by the 04 (money) tests.
 * Filters are applied for real, reads stop at 1,000 rows like the real
 * project, and the functions from migrations 101, 111, 112 and 114 are written out
 * again here. Those copies let the app code be tested; the SQL itself is
 * proved in supabase/tests/database/04_payments.test.sql.
 */
import { can, type Permission, type RoleName } from "@/lib/permissions";

export type Row = Record<string, unknown>;
type Err = { message: string; code?: string };
type Result = { data: unknown; error: Err | null; count?: number | null };

export interface MoneyDb {
  userId: string | null;
  tables: Record<string, Row[]>;
  failOn: Set<string>;
}

let nextId = 0;
export const newId = () => `00000000-0000-4000-8000-${String((nextId += 1)).padStart(12, "0")}`;
export const createMoneyDb = (): MoneyDb => ({ userId: "u1", tables: {}, failOn: new Set() });
export const rows = (db: MoneyDb, table: string) => (db.tables[table] ??= []);

const ACTIVE = ["creating", "open", "processing"];
const refuse = (message: string, code = "P0001"): Result => ({ data: null, error: { message, code } });
const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100);

function insertProblem(db: MoneyDb, table: string, row: Row): Err | null {
  const clash = { message: "duplicate key value", code: "23505" };
  const others = rows(db, table).filter((r) => r !== row);
  if (others.some((r) => r.id === row.id)) return clash;
  if (table === "payment_checkouts" && ACTIVE.includes(String(row.status))) {
    if (row.payment_id && others.some((r) => r.payment_id === row.payment_id && ACTIVE.includes(String(r.status)))) return clash;
    if (row.purpose === "rehearsal" && others.some((r) => r.purpose === "rehearsal" && r.org_id === row.org_id && ACTIVE.includes(String(r.status)))) return clash;
  }
  if (table === "donations" && others.some((r) => r.stripe_payment_intent_id === row.stripe_payment_intent_id)) return clash;
  if (table === "stripe_webhook_events" && others.some((r) => r.event_id === row.event_id)) return clash;
  return null;
}

const functions: Record<string, (db: MoneyDb, a: Row) => Result> = {
  record_checkout_payment(db, a) {
    const c = rows(db, "payment_checkouts").find((r) => r.id === a.p_checkout);
    if (!c) return refuse("We couldn't find that checkout.", "P0002");
    if (c.checkout_id && c.checkout_id !== a.p_checkout_id) return refuse("This payment belongs to a different checkout.");
    if (c.status === "paid") {
      return { data: { recorded: false, org_id: c.org_id, payment_id: c.payment_id, excess_cents: c.excess_settled_at ? 0 : c.excess_cents ?? 0 }, error: null };
    }
    if (c.amount_cents !== a.p_amount_cents) return refuse("The amount paid does not match the checkout.");
    Object.assign(c, { checkout_id: a.p_checkout_id, provider_payment_id: a.p_provider_payment_id, status: "paid" });
    if (c.purpose === "rehearsal") return { data: { recorded: true, org_id: c.org_id, payment_id: null, excess_cents: 0 }, error: null };
    const p = rows(db, "payments").find((r) => r.id === c.payment_id)!;
    const prior = cents(p.paid_amount);
    const due = cents(p.amount);
    let toward = Number(c.amount_cents) - Number(c.late_fee_cents ?? 0);
    let excess = Math.min(Math.max(prior + toward - due, 0), toward);
    let fee = Number(c.late_fee_cents ?? 0);
    if (excess === toward) { excess = toward = Number(c.amount_cents); fee = 0; }
    const paid = prior + toward - excess;
    Object.assign(p, { paid_amount: paid / 100, status: paid >= due ? "paid" : "partial", late_fee: fee > 0 ? 0 : p.late_fee, method: "stripe", stripe_payment_intent_id: a.p_provider_payment_id });
    c.excess_cents = excess;
    rows(db, "payment_receipts").push({
      id: newId(), org_id: p.org_id, payment_id: p.id, member_id: p.member_id, kind: "payment", status: "cleared", method: "card", mode: c.mode,
      amount_cents: c.amount_cents, applied_cents: toward - excess, late_fee_cents: fee, checkout_ref: c.id, provider: c.provider, provider_payment_id: a.p_provider_payment_id,
    });
    return { data: { recorded: true, org_id: p.org_id, payment_id: p.id, member_id: p.member_id, excess_cents: excess }, error: null };
  },
  settle_checkout_excess(db, a) {
    const c = rows(db, "payment_checkouts").find((r) => r.id === a.p_checkout);
    if (!c || !c.excess_cents || c.excess_settled_at) return { data: false, error: null };
    c.excess_settled_at = new Date().toISOString();
    rows(db, "payment_receipts").push({ id: newId(), org_id: c.org_id, payment_id: c.payment_id, kind: "refund", status: "cleared", method: "card", mode: c.mode, created_at: new Date().toISOString(), amount_cents: c.excess_cents, applied_cents: 0, checkout_ref: c.id, provider_payment_id: c.provider_payment_id });
    return { data: true, error: null };
  },
  record_manual_payment(db, a) {
    const p = rows(db, "payments").find((r) => r.id === a.p_payment && r.org_id === a.p_org);
    if (!p) return refuse("We couldn't find that charge.", "P0002");
    const seen = rows(db, "payment_receipts").find((r) => a.p_request_key && r.request_key === a.p_request_key);
    if (seen) return { data: { recorded: false, receipt_id: seen.id, paid_amount: p.paid_amount, status: p.status }, error: null };
    p.paid_amount = Number(p.paid_amount ?? 0) + Number(a.p_amount_cents) / 100;
    p.status = Number(p.paid_amount) >= Number(p.amount) ? "paid" : "partial";
    const receipt = { id: newId(), org_id: p.org_id, payment_id: p.id, member_id: p.member_id, kind: "payment", status: "cleared", method: a.p_method, amount_cents: a.p_amount_cents, applied_cents: a.p_amount_cents, request_key: a.p_request_key, recorded_by: a.p_actor };
    rows(db, "payment_receipts").push(receipt);
    return { data: { recorded: true, receipt_id: receipt.id, paid_amount: p.paid_amount, status: p.status }, error: null };
  },
  start_payment_refund(db, a) {
    const p = rows(db, "payments").find((r) => r.id === a.p_payment && r.org_id === a.p_org);
    if (!p) return refuse("We couldn't find that charge.", "P0002");
    const all = rows(db, "payment_receipts").filter((r) => r.payment_id === p.id);
    let refund = all.find((r) => r.kind === "refund" && a.p_request_key && r.request_key === a.p_request_key) ?? all.find((r) => r.kind === "refund" && r.status === "processing");
    const resumed = Boolean(refund);
    if (!refund) {
      const src = a.p_card ? all.find((r) => r.kind === "payment" && r.status === "cleared" && r.provider_payment_id) : undefined;
      if (a.p_card && !src) return refuse("There is no card payment left to refund on this charge.");
      const max = Math.min(cents(p.paid_amount), src ? Number(src.applied_cents) : Infinity);
      const amount = Math.min(Number(a.p_amount_cents ?? max), max);
      if (amount <= 0) return refuse("There is nothing to refund on this charge.");
      const fee = src && amount === src.applied_cents ? Number(src.late_fee_cents ?? 0) : 0;
      refund = { id: newId(), created_at: new Date().toISOString(), org_id: p.org_id, payment_id: p.id, kind: "refund", status: "processing", method: a.p_card ? "card" : "other", mode: src?.mode ?? null, amount_cents: amount + fee, applied_cents: amount, request_key: a.p_request_key ?? null, provider: src?.provider ?? null, provider_payment_id: src?.provider_payment_id ?? null };
      rows(db, "payment_receipts").push(refund);
    }
    return { data: { refund_id: refund.id, amount_cents: refund.amount_cents, mode: refund.mode, provider: refund.provider, provider_payment_id: refund.provider_payment_id, resumed }, error: null };
  },
  finish_payment_refund(db, a) {
    const r = rows(db, "payment_receipts").find((x) => x.id === a.p_refund)!;
    const p = rows(db, "payments").find((x) => x.id === r.payment_id)!;
    if (r.status === "processing" || (r.status === "failed" && a.p_ok)) {
      r.status = a.p_ok ? "cleared" : "failed";
      if (a.p_ok) {
        p.paid_amount = Math.max(0, cents(p.paid_amount) - Number(r.applied_cents)) / 100;
        p.status = p.paid_amount === 0 ? "refunded" : "partial";
      }
    }
    return { data: { id: p.id, paid_amount: p.paid_amount, status: p.status }, error: null };
  },
  // `accessEnded` stands for what the app can't see, such as expired support access.
  has_permission(db, a) {
    const m = rows(db, "org_members").find((r) => r.org_id === a.p_org_id && r.user_id === db.userId);
    const live = m && !m.accessEnded && !["removed", "pending_invite", "suspended"].includes(String(m.status));
    return { data: Boolean(live && can(m.role as RoleName, a.p_permission as Permission)), error: null };
  },
  record_card_donation(db, a) {
    const campaign = rows(db, "philanthropy_campaigns").find((c) => c.id === a.p_campaign && c.org_id === a.p_org);
    if (!campaign) return refuse("This campaign does not belong to that chapter.");
    if (rows(db, "organizations").some((o) => o.stripe_account_id === a.p_account && o.id !== a.p_org)) return refuse("This donation was paid into another chapter's account.");
    const donations = rows(db, "donations");
    const recorded = !donations.some((d) => d.stripe_payment_intent_id && [a.p_checkout_id, a.p_payment_ref].includes(d.stripe_payment_intent_id));
    if (recorded) {
      donations.push({ id: newId(), campaign_id: a.p_campaign, org_id: a.p_org, donor_name: a.p_donor_name || "Guest", donor_email: a.p_donor_email || null, amount: Number(a.p_amount_cents) / 100, message: a.p_message || null, is_anonymous: a.p_anonymous, stripe_payment_intent_id: a.p_payment_ref || a.p_checkout_id });
      rows(db, "audit_logs").push({ id: newId(), org_id: a.p_org, action: "donation_received", resource_id: a.p_campaign });
    }
    campaign.raised_amount = donations.filter((d) => d.campaign_id === a.p_campaign).reduce((sum, d) => sum + Number(d.amount), 0);
    return { data: { recorded, raised: campaign.raised_amount }, error: null };
  },
  report_payment_mismatch(db, a) {
    const seen = rows(db, "payment_mismatches").find((m) => m.org_id === a.p_org && m.mismatch_key === a.p_key);
    if (seen && !seen.resolved_at) return { data: false, error: null };
    if (seen) seen.resolved_at = null;
    else rows(db, "payment_mismatches").push({ id: newId(), org_id: a.p_org, mismatch_key: a.p_key, detail: a.p_detail, resolved_at: null });
    rows(db, "tasks").push({ id: newId(), org_id: a.p_org, title: "Check a card payment that does not match" });
    return { data: true, error: null };
  },
};

export function moneyClient(db: MoneyDb) {
  function from(table: string) {
    const tests: Array<(row: Row) => boolean> = [];
    let op = "select";
    let values: Row | Row[] = {};
    let max = 1000;
    let sort: { column: string; ascending: boolean } | null = null;
    let counting = false;

    function run(): Result {
      if (db.failOn.has(`${table}.${op}`)) return { data: null, error: { message: "db failure" } };
      const all = rows(db, table);
      if (op === "insert" || op === "upsert") {
        const added: Row[] = [];
        for (const v of [values].flat()) {
          const row: Row = { id: newId(), created_at: new Date().toISOString(), ...v };
          const key = table === "org_payment_settings" ? "org_id" : table === "platform_settings" ? "key" : "id";
          const existing = op === "upsert" ? all.find((r) => r[key] === row[key]) : undefined;
          if (existing) { Object.assign(existing, v); added.push(existing); continue; }
          const problem = insertProblem(db, table, row);
          if (problem) return { data: null, error: problem };
          all.push(row);
          added.push(row);
        }
        return { data: added, error: null };
      }
      let matched = all.filter((row) => tests.every((test) => test(row)));
      if (op === "update") matched.forEach((row) => Object.assign(row, values));
      if (op === "delete") db.tables[table] = all.filter((row) => !matched.includes(row));
      const count = counting ? matched.length : null;
      if (sort) {
        const { column, ascending } = sort;
        matched = [...matched].sort((a, b) => (String(a[column]) < String(b[column]) ? -1 : 1) * (ascending ? 1 : -1));
      }
      return { data: matched.slice(0, Math.min(max, 1000)).map((r) => ({ ...r })), error: null, count };
    }
    const one = async () => {
      const r = run();
      return { ...r, data: (r.data as Row[] | null)?.[0] ?? null };
    };
    const where = (column: string, test: (v: unknown) => boolean) => {
      if (!column.includes(".")) tests.push((row) => test(row[column] ?? null));
      return query;
    };
    const write = (kind: string) => (v: Row | Row[] = {}) => { op = kind; values = v; return query; };
    const query = {
      select: (_columns?: string, options?: { count?: string }) => { counting = Boolean(options?.count); return query; },
      insert: write("insert"), update: write("update"), upsert: write("upsert"), delete: write("delete"),
      eq: (c: string, v: unknown) => where(c, (x) => x === v),
      neq: (c: string, v: unknown) => where(c, (x) => x !== v),
      in: (c: string, v: unknown[]) => where(c, (x) => v.includes(x)),
      is: (c: string, v: unknown) => where(c, (x) => x === v),
      gt: (c: string, v: unknown) => where(c, (x) => x !== null && String(x) > String(v)),
      gte: (c: string, v: unknown) => where(c, (x) => x !== null && String(x) >= String(v)),
      lt: (c: string, v: unknown) => where(c, (x) => x !== null && String(x) < String(v)),
      not: (c: string, how: string, list: unknown) => where(c, (x) => how === "is" ? x !== list : !String(list).replace(/[()]/g, "").split(",").includes(String(x))),
      order: (column: string, o?: { ascending?: boolean }) => { sort ??= { column, ascending: o?.ascending !== false }; return query; },
      limit: (n: number) => { max = n; return query; },
      single: one, maybeSingle: one,
      then: (resolve: (r: Result) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve().then(run).then(resolve, reject),
    };
    return query;
  }
  const rpc = async (name: string, args: Row): Promise<Result> => {
    if (db.failOn.has(`rpc.${name}`)) return { data: null, error: { message: "db failure" } };
    const fn = functions[name];
    return fn ? fn(db, args) : { data: null, error: { message: `no function ${name}`, code: "PGRST202" } };
  };
  return { from, rpc, auth: { getUser: async () => ({ data: { user: db.userId ? { id: db.userId, email: "p@test.local" } : null } }) } };
}

export const ORG = "11111111-1111-4111-8111-111111111111";
export const ORG2 = "11111111-1111-4111-8111-222222222222";
export const CHARGE = "44444444-4444-4444-8444-444444444444";

/** A chapter that passed the $1 test and may take test card payments. */
export function seedReadyChapter(db: MoneyDb): void {
  const settings = { stripe_connect: { charges_enabled: true } };
  db.tables = {
    platform_settings: [{ key: "payments_mode", value: { mode: "test" } }],
    organizations: [{ id: ORG, name: "Alpha", stripe_account_id: "acct_alpha", settings }],
    org_payment_settings: [{ org_id: ORG, mode: "test", rehearsal_account_id: "acct_alpha", rehearsal_passed_at: "2026-12-01T00:00:00Z" }],
    org_members: [
      { id: "m1", org_id: ORG, user_id: "u1", role: "general_member", status: "active", organizations: { settings } },
      { id: "m2", org_id: ORG, user_id: "u-treasurer", role: "treasurer", status: "active", organizations: { settings } },
    ],
    member_profiles: [{ id: "p1", org_id: ORG, user_id: "u1", full_name: "Sam Lee", email: "sam@test.local", phone: "5551230001", membership_status: "active" }],
    payments: [{
      id: CHARGE, org_id: ORG, member_id: "p1", amount: 100, paid_amount: 0, status: "pending", due_date: "2099-01-01", late_fee: 0,
      parent_pay_token: "parent-token", payment_items: { title: "Fall dues" }, member_profiles: { user_id: "u1", full_name: "Sam Lee", email: "sam@test.local" }, organizations: { name: "Alpha" },
    }],
  };
}
