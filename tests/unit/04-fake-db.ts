import { campaignStatus } from "@/lib/status";
/**
 * In-memory stand-in for the Supabase clients, used by the 04 (money) tests.
 * Filters are applied for real, reads stop at 1,000 rows like the real
 * project, and the functions from migrations 101, 222, 223, 225 and 227 are written out
 * again here. Those copies let the app code be tested; the SQL itself is
 * proved in supabase/tests/database/04_payments.test.sql and, for dues,
 * aman_1_dues_schedule.test.sql.
 */
import { addDaysToKey, dateKeyInZone } from "@/lib/datetime";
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

/** The instant a calendar day begins in a zone, like `day::timestamp AT TIME ZONE zone`. */
function dayStart(day: string, zone: string): string {
  let at = Date.parse(`${day}T00:00:00Z`) - 14 * 3_600_000;
  while (dateKeyInZone(new Date(at), zone) < day) at += 15 * 60_000;
  return new Date(at).toISOString();
}

/** The day of `month` (YYYY-MM) a monthly charge falls on, kept inside short months. */
function monthlyDay(month: string, anchor: number): string {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(Math.min(anchor, last)).padStart(2, "0")}`;
}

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

/** Late fees kept, like migration 320: refunds taken off, and only what the provider confirmed. */
const lateFees = (receipts: Row[]) => receipts
  .filter((r) => r.payment_id && (r.status === "cleared" || (r.kind === "payment" && r.status === "disputed")))
  .reduce((sum, r) => sum + (r.kind === "refund" ? -1 : 1) * Number(r.late_fee_cents ?? 0), 0) / 100;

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
      refund = { id: newId(), created_at: new Date().toISOString(), org_id: p.org_id, payment_id: p.id, kind: "refund", status: "processing", method: a.p_card ? "card" : "other", mode: src?.mode ?? null, amount_cents: amount + fee, applied_cents: amount, late_fee_cents: fee, request_key: a.p_request_key ?? null, provider: src?.provider ?? null, provider_payment_id: src?.provider_payment_id ?? null };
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
  // Migration 227. One call runs start to finish, as the row lock makes it do in SQL.
  post_recurring_dues(db, a) {
    const item = rows(db, "payment_items").find((r) => r.id === a.p_item && r.recurring);
    if (!item) return { data: 0, error: null };
    const zone = String(rows(db, "organizations").find((o) => o.id === item.org_id)?.timezone ?? "America/Chicago");
    const dayOf = (instant: unknown) => dateKeyInZone(new Date(String(instant)), zone);
    const today = dayOf(a.p_now);
    const last = item.last_recurring_at ?? item.created_at;
    if (!last) return { data: 0, error: null };
    const monthly = item.recurring_interval === "monthly";
    let cycle: string;
    if (monthly) {
      const anchor = Number(dayOf(item.created_at ?? last).slice(8));
      cycle = monthlyDay(today.slice(0, 7), anchor);
      if (cycle > today) cycle = monthlyDay(addDaysToKey(`${today.slice(0, 7)}-01`, -1).slice(0, 7), anchor);
      if (cycle <= dayOf(last)) return { data: 0, error: null };
    } else {
      const days = item.recurring_interval === "weekly" ? 7 : item.recurring_interval === "annually" ? 365 : 120;
      cycle = addDaysToKey(dayOf(last), days);
      if (today < cycle) return { data: 0, error: null };
    }
    const members = rows(db, "member_profiles").filter((m) => m.org_id === item.org_id && ["active", "new_member"].includes(String(m.membership_status)));
    for (const m of members) {
      rows(db, "payments").push({ id: newId(), created_at: new Date().toISOString(), org_id: item.org_id, member_id: m.id, payment_item_id: item.id, amount: item.amount, paid_amount: 0, status: "pending", due_date: addDaysToKey(today, 30) });
    }
    if (members.length) item.last_recurring_at = monthly ? dayStart(cycle, zone) : a.p_now;
    return { data: members.length, error: null };
  },
  mark_overdue_charges(db, a) {
    const today = (org: unknown) => dateKeyInZone(String(a.p_now), String(rows(db, "organizations").find((o) => o.id === org)?.timezone ?? "America/Chicago"));
    const batch = rows(db, "payments")
      .filter((p) => ["pending", "partial"].includes(String(p.status)) && p.due_date && String(p.due_date) < today(p.org_id))
      .sort((x, y) => (String(x.id) < String(y.id) ? -1 : 1)).slice(0, 200);
    batch.forEach((p) => { p.status = "overdue"; });
    const recipients = batch.flatMap((p) => {
      const userId = rows(db, "member_profiles").find((m) => m.id === p.member_id)?.user_id;
      const here = userId && rows(db, "org_members").some((m) => m.org_id === p.org_id && m.user_id === userId && !["removed", "pending_invite"].includes(String(m.status)));
      return here ? [{ userId }] : [];
    });
    return { data: [{ marked: batch.length, recipients }], error: null };
  },
  // The nightly job wrapper asks this after every run; alerts have their own tests (06).
  record_scheduled_job_alert: () => ({ data: false, error: null }),
  // `accessEnded` stands for what the app can't see, such as expired support access.
  has_permission(db, a) {
    const m = rows(db, "org_members").find((r) => r.org_id === a.p_org_id && r.user_id === db.userId);
    const live = m && !m.accessEnded && !["removed", "pending_invite", "suspended"].includes(String(m.status));
    return { data: Boolean(live && can(m.role as RoleName, a.p_permission as Permission)), error: null };
  },
  platform_money_totals(db) {
    const sum = (table: string, column: string) => rows(db, table).reduce((total, r) => total + Number(r[column] ?? 0), 0);
    return { data: [{ applied_to_charges: sum("payments", "paid_amount"), late_fees_received: lateFees(rows(db, "payment_receipts")), donations_received: sum("donations", "amount") }], error: null };
  },
  /** Like 370: looks, counts and charges in one step. */
  charge_members(db, a) {
    const items = rows(db, "payment_items"), given = rows(db, "payments");
    const same = (i: Row) => i.title === a.p_title && Number(i.amount) === a.p_amount && (i.due_date ?? null) === a.p_due_date;
    const m = rows(db, "org_members").find((r) => r.org_id === a.p_org_id && r.user_id === db.userId);
    if (!m || ["removed", "pending_invite", "suspended"].includes(String(m.status)) || !can(m.role as RoleName, "manage_payments")) return refuse("You can't charge members in this chapter.", "42501");
    const earlier = items.find((i) => i.id === a.p_id);
    if (earlier) {
      if (earlier.org_id !== a.p_org_id) return refuse("Refresh and start this charge again.");
      if (!same(earlier)) return refuse(`Members were already charged $${Number(earlier.amount).toFixed(2)} for "${earlier.title}". Refresh to see it before charging again.`);
      return { data: { result: "repeated", item: earlier, members: given.filter((p) => p.payment_item_id === a.p_id).length }, error: null };
    }
    // The last one added is the newest.
    const made = items.filter((i) => i.org_id === a.p_org_id && same(i) && Date.parse(String(i.created_at)) > Date.now() - 600_000).at(-1);
    if (made && made.id !== a.p_again_after) return { data: { result: "just_charged", item_id: made.id }, error: null };
    const members = rows(db, "member_profiles").filter((p) => p.org_id === a.p_org_id && ["active", "new_member"].includes(String(p.membership_status)));
    if (a.p_expected_count !== null && a.p_expected_count !== members.length) return { data: { result: "count_changed", members: members.length }, error: null };
    if (db.failOn.has("payment_items.insert") || db.failOn.has("payments.insert")) return { data: null, error: { message: "db failure" } };
    const now = new Date().toISOString();
    const item = { id: a.p_id, org_id: a.p_org_id, title: a.p_title, amount: a.p_amount, category: a.p_category, due_date: a.p_due_date, recurring: a.p_recurring_interval !== null, recurring_interval: a.p_recurring_interval, last_recurring_at: a.p_recurring_interval ? now : null, created_at: now };
    items.push(item);
    for (const p of members) given.push({ id: newId(), created_at: now, org_id: a.p_org_id, member_id: p.id, payment_item_id: a.p_id, amount: a.p_amount, paid_amount: 0, status: "pending", due_date: a.p_due_date, late_fee: a.p_late_fee });
    return { data: { result: "charged", item, members: members.length }, error: null };
  },
  org_late_fees_received: (db, a) => ({ data: lateFees(rows(db, "payment_receipts").filter((r) => r.org_id === a.p_org_id)), error: null }),
  record_offline_donation(db, a) {
    const campaign = rows(db, "philanthropy_campaigns").find((c) => c.id === a.p_campaign && c.org_id === a.p_org);
    if (!campaign) return refuse("This campaign does not belong to that chapter.");
    const zone = String(rows(db, "organizations").find((o) => o.id === a.p_org)?.timezone ?? "America/Chicago");
    const status = campaignStatus(campaign, zone);
    if (status !== "active") return { data: { status }, error: null };
    const id = newId();
    rows(db, "donations").push({ id, campaign_id: a.p_campaign, org_id: a.p_org, amount: a.p_amount, donor_name: a.p_donor_name });
    campaign.raised_amount = rows(db, "donations").filter((d) => d.campaign_id === a.p_campaign).reduce((sum, d) => sum + Number(d.amount), 0);
    return { data: { status: "recorded", donation_id: id, raised: campaign.raised_amount }, error: null };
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
    let start = 0;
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
      return { data: matched.slice(start, start + Math.min(max, 1000)).map((r) => ({ ...r })), error: null, count };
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
      or: () => query,
      order: (column: string, o?: { ascending?: boolean }) => { sort ??= { column, ascending: o?.ascending !== false }; return query; },
      limit: (n: number) => { max = n; return query; },
      range: (first: number, last: number) => { start = first; max = last - first + 1; return query; },
      single: one, maybeSingle: one,
      then: (resolve: (r: Result) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve().then(run).then(resolve, reject),
    };
    return query;
  }
  const call = async (name: string, args: Row): Promise<Result> => {
    if (db.failOn.has(`rpc.${name}`)) return { data: null, error: { message: "db failure" } };
    const fn = functions[name];
    return fn ? fn(db, args) : { data: null, error: { message: `no function ${name}`, code: "PGRST202" } };
  };
  // `.single()` turns a one-row table result into that row.
  const rpc = (name: string, args: Row) => {
    const result = call(name, args);
    return Object.assign(result, {
      single: async () => {
        const r = await result;
        return Array.isArray(r.data) ? { ...r, data: r.data[0] ?? null } : r;
      },
    });
  };
  return { from, rpc, auth: { getUser: async () => ({ data: { user: db.userId ? { id: db.userId, email: "p@test.local", email_confirmed_at: "2026-01-01T00:00:00Z" } : null } }) } };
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
