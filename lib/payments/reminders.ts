import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { sendBulkEmail, textToHtml } from "@/lib/email";
import { computeLedger, type LedgerCharge } from "@/lib/finance-ledger";
import { createNotification } from "@/lib/notifications";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { normalizePhone } from "@/lib/phone";
import { personalizeReminderMessage } from "@/lib/reminder-personalize";
import { getOrgSmsDisplayName } from "@/lib/sms-branding";
import { fetchAllRows } from "@/lib/supabase/paging";
import { sendSms } from "@/lib/twilio";

export const DEFAULT_REMINDER =
  "Hi [First Name], this is a reminder that your dues of $[Amount] are due on [Date]. Please sign in to TouseOS to make a payment.";

export type ReminderChannel = "in_app" | "email" | "sms" | "both" | "all";

export interface ReminderChoice {
  audience: "all_members" | "all_unpaid" | "unpaid_only" | "overdue_only" | "individual";
  memberIds?: string[];
  includeHardship: boolean;
  includePaymentPlans: boolean;
  sendVia: ReminderChannel;
}

interface Recipient {
  memberId: string;
  name: string;
  owed: number;
  dueDate: string | null;
  /** Where the message goes. At least one is set. */
  userId: string | null;
  email: string | null;
  phone: string | null;
}

export interface ReminderPlan {
  recipients: Recipient[];
  /** How many people get a message, and how many on each channel. */
  people: number;
  /** Of those people, how many are late. */
  late: number;
  /** Left out because they are paying on a plan. */
  onPlan: number;
  inApp: number;
  email: number;
  text: number;
  /** Chosen, but asked not to get texts. */
  optedOut: number;
  /** Chosen, but with no way to reach them on this channel. */
  unreachable: number;
}

interface MemberRow {
  id: string;
  user_id: string | null;
  full_name: string | null;
  email: string | null;
}

/**
 * Exactly who a reminder would reach: one entry per member, with everything
 * they owe added up. The preview and the send both use this, so the number
 * shown is the number sent. Amounts follow the shared dues rules, so the
 * count matches the one on the Dues page.
 *
 * `supabase` is the sender's own client, so the database decides whose charges
 * they may see. `service` reads what must be complete to leave someone out,
 * and phone numbers, which signed-in people can't read (migration 218).
 */
export async function planReminders(supabase: SupabaseClient, service: SupabaseClient, orgId: string, choice: ReminderChoice): Promise<ReminderPlan> {
  const [charges, members, bank, timeZone] = await Promise.all([
    fetchAllRows<LedgerCharge>(() => supabase.from("payments").select("id, member_id, amount, paid_amount, status, due_date, created_at").eq("org_id", orgId)),
    fetchAllRows<MemberRow>(() => supabase.from("member_profiles").select("id, user_id, full_name, email").eq("org_id", orgId)),
    fetchAllRows<{ id: string; payment_id: string | null }>(() => service.from("payment_checkouts").select("id, payment_id").eq("org_id", orgId).eq("status", "processing")),
    loadOrgTimeZone(service, orgId),
  ]);
  if (charges.error) throw charges.error;
  if (members.error) throw members.error;
  if (bank.error) throw bank.error;

  // Money already on its way from the bank is not something to chase.
  const onItsWay = new Set(bank.data.map((c) => c.payment_id));
  const balances = computeLedger(charges.data, { timeZone }).charges.filter((c) => c.memberId && !onItsWay.has(c.id));
  const owing = balances.filter((c) => c.outstanding > 0 && (choice.audience !== "overdue_only" || c.overdue));

  const late = new Set(balances.filter((c) => c.outstanding > 0 && c.overdue).map((c) => c.memberId!));

  const totals = new Map<string, { owed: number; dueDate: string | null }>();
  for (const charge of owing) {
    const total = totals.get(charge.memberId!) ?? { owed: 0, dueDate: null };
    total.owed += charge.outstanding;
    if (charge.dueDate && (!total.dueDate || charge.dueDate < total.dueDate)) total.dueDate = charge.dueDate;
    totals.set(charge.memberId!, total);
  }

  let chosen = new Set(choice.audience === "all_members" ? balances.map((c) => c.memberId!) : totals.keys());
  if (choice.audience === "individual") {
    const picked = new Set(choice.memberIds ?? []);
    chosen = new Set([...chosen].filter((id) => picked.has(id)));
  }
  if (!choice.includeHardship) {
    const approved = await fetchAllRows<{ id: string; member_id: string }>(() =>
      service.from("hardship_requests").select("id, member_id").eq("org_id", orgId).eq("status", "approved"));
    if (approved.error) throw approved.error;
    for (const h of approved.data) chosen.delete(h.member_id);
  }
  let onPlan = 0;
  if (!choice.includePaymentPlans) {
    const plans = await fetchAllRows<{ id: string; payment_id: string }>(() =>
      service.from("payment_plans").select("id, payment_id, payments!inner(org_id)").eq("payments.org_id", orgId));
    if (plans.error) throw plans.error;
    const planned = new Set(plans.data.map((p) => p.payment_id));
    // The whole person is left out, whichever charge the plan is for.
    for (const charge of balances) if (charge.outstanding > 0 && planned.has(charge.id) && chosen.delete(charge.memberId!)) onPlan += 1;
  }

  const people = members.data.filter((m) => chosen.has(m.id) && m.full_name);
  const { sendVia } = choice;
  const wantsText = sendVia === "sms" || sendVia === "all";
  const phones = wantsText ? await loadPhones(service, orgId, people.map((m) => m.id)) : new Map<string, string>();
  const optedOutPhones = await loadOptOuts(service, [...phones.values()].map(normalizePhone));

  let optedOut = 0;
  const recipients: Recipient[] = [];
  for (const m of people) {
    const phone = normalizePhone(phones.get(m.id));
    const saidNo = phone !== null && optedOutPhones.has(phone);
    if (saidNo) optedOut += 1;
    const recipient: Recipient = {
      memberId: m.id,
      name: m.full_name!,
      owed: totals.get(m.id)?.owed ?? 0,
      dueDate: totals.get(m.id)?.dueDate ?? null,
      userId: sendVia !== "email" && sendVia !== "sms" ? m.user_id : null,
      email: sendVia !== "in_app" && sendVia !== "sms" ? m.email : null,
      phone: phone && !saidNo ? phones.get(m.id)! : null,
    };
    if (recipient.userId || recipient.email || recipient.phone) recipients.push(recipient);
  }
  return {
    recipients,
    people: recipients.length,
    late: recipients.filter((r) => late.has(r.memberId)).length,
    onPlan,
    inApp: recipients.filter((r) => r.userId).length,
    email: recipients.filter((r) => r.email).length,
    text: recipients.filter((r) => r.phone).length,
    optedOut,
    unreachable: people.length - recipients.length - (sendVia === "sms" ? optedOut : 0),
  };
}

/** Only this chapter, and only the people being reminded. */
async function loadPhones(service: SupabaseClient, orgId: string, memberIds: string[]): Promise<Map<string, string>> {
  const phones = new Map<string, string>();
  for (let i = 0; i < memberIds.length; i += 200) {
    const { data, error } = await service.from("member_profiles").select("id, phone").eq("org_id", orgId).in("id", memberIds.slice(i, i + 200));
    if (error) throw error;
    for (const row of data ?? []) if (row.phone?.trim()) phones.set(String(row.id), row.phone.trim());
  }
  return phones;
}

/** Throws when the list can't be read: not knowing is not permission to text. */
async function loadOptOuts(service: SupabaseClient, phones: Array<string | null>): Promise<Set<string>> {
  const known = [...new Set(phones.filter((p): p is string => Boolean(p)))];
  const found = new Set<string>();
  for (let i = 0; i < known.length; i += 200) {
    const { data, error } = await service.from("sms_opt_outs").select("phone").in("phone", known.slice(i, i + 200));
    if (error) throw error;
    for (const row of data ?? []) found.add(String(row.phone));
  }
  return found;
}

/** Sends one message per person. One failure does not stop the others. */
export async function sendReminders(
  service: SupabaseClient,
  orgId: string,
  plan: ReminderPlan,
  words: { template: string; perMember: Record<string, string> },
): Promise<{ inApp: number; email: number; text: number; notReached: number }> {
  const sent = { inApp: 0, email: 0, text: 0, notReached: 0 };
  const orgName = plan.text > 0 ? await getOrgSmsDisplayName(service, orgId) : undefined;

  for (const r of plan.recipients) {
    const message = personalizeReminderMessage(
      words.perMember[r.memberId]?.trim() || words.template,
      { full_name: r.name },
      { amount: r.owed, paid_amount: 0, due_date: r.dueDate },
    );
    let reached = false;
    if (r.userId) {
      const ok = await attempt(async () => !(await createNotification(service, {
        userId: r.userId!, orgId, type: "payment_reminder", title: "Payment reminder", body: message, link: "/payments",
      })).error);
      if (ok) { sent.inApp += 1; reached = true; }
    }
    if (r.email) {
      const ok = await attempt(async () => (await sendBulkEmail({
        to: [r.email!], subject: "Payment reminder from your chapter", html: textToHtml(message),
      })).sent > 0);
      if (ok) { sent.email += 1; reached = true; }
    }
    if (r.phone) {
      // sendSms checks the opt-out list and the daily limit again.
      const ok = await attempt(async () => Boolean((await sendSms(r.phone!, message, { orgName, orgId })).sid));
      if (ok) { sent.text += 1; reached = true; }
    }
    if (!reached) sent.notReached += 1;
  }
  return sent;
}

async function attempt(send: () => Promise<boolean>): Promise<boolean> {
  try {
    return await send();
  } catch {
    return false;
  }
}
