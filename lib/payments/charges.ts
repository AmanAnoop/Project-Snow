import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { logError } from "@/lib/api/errors";
import { fetchAllRows } from "@/lib/supabase/paging";

export interface NewCharge {
  orgId: string;
  title: string;
  amount: number;
  category?: string;
  dueDate?: string | null;
  lateFee?: number;
  recurring?: boolean;
  recurringInterval?: string | null;
  /** Made by the form. Sending the same form twice makes one charge. */
  requestKey?: string;
  /** The number of members the person was shown. */
  expectedCount?: number;
}

/** Nobody was charged: the number of members isn't the one that was shown. */
export class ChargeCountChanged extends Error {
  constructor(readonly members: number) {
    super("The number of members changed");
  }
}

export interface ChargeResult {
  item: { id: string } & Record<string, unknown>;
  membersCharged: number;
  repeated: boolean;
}

async function membersToCharge(service: SupabaseClient, orgId: string): Promise<Array<{ id: string }>> {
  const members = await fetchAllRows<{ id: string }>(() =>
    service.from("member_profiles").select("id").eq("org_id", orgId).in("membership_status", ["active", "new_member"]));
  if (members.error) throw members.error;
  return members.data;
}

/** How many members a new charge would go to. The charge itself uses the same list. */
export async function countMembersToCharge(service: SupabaseClient, orgId: string): Promise<number> {
  return (await membersToCharge(service, orgId)).length;
}

/** Whether this form already made its charge, so sending it again only answers what happened. */
export async function alreadyCharged(service: SupabaseClient, orgId: string, requestKey: string | undefined): Promise<boolean> {
  if (!requestKey) return false;
  const { data, error } = await service.from("payment_items").select("id").eq("id", requestKey).eq("org_id", orgId).maybeSingle();
  if (error) throw error;
  return data !== null;
}

const REPEAT_MINUTES = 10;

/**
 * The same charge (name, amount and due date) made a moment ago from another
 * form or phone, if there is one. Lost answers and two officers at once look
 * like this, so the person is asked before members are charged again.
 */
export async function sameChargeJustMade(
  service: SupabaseClient,
  charge: Pick<NewCharge, "orgId" | "title" | "amount" | "dueDate" | "requestKey">,
): Promise<boolean> {
  const { data, error } = await service.from("payment_items").select("id, amount, due_date")
    .eq("org_id", charge.orgId).eq("title", charge.title)
    .gte("created_at", new Date(Date.now() - REPEAT_MINUTES * 60_000).toISOString());
  if (error) throw error;
  return (data ?? []).some((i) => i.id !== charge.requestKey && Number(i.amount) === charge.amount
    && (i.due_date ? String(i.due_date).slice(0, 10) : null) === (charge.dueDate || null));
}

/**
 * Adds one charge for every active member, all of them or none. The caller has
 * already checked that this person may charge members.
 */
export async function chargeActiveMembers(
  service: SupabaseClient,
  charge: NewCharge,
): Promise<ChargeResult> {
  const members = await membersToCharge(service, charge.orgId);
  // Someone joined or left since the count was shown: charge nobody until it is seen again.
  if (charge.expectedCount !== undefined && charge.expectedCount !== members.length && !(await alreadyCharged(service, charge.orgId, charge.requestKey))) {
    throw new ChargeCountChanged(members.length);
  }

  const { data: item, error } = await service.from("payment_items").insert({
    // The form's key is the charge's own id, so the second copy can't be saved.
    ...(charge.requestKey ? { id: charge.requestKey } : {}),
    org_id: charge.orgId,
    title: charge.title,
    amount: charge.amount,
    category: charge.category ?? "dues",
    due_date: charge.dueDate || null,
    recurring: Boolean(charge.recurring),
    recurring_interval: charge.recurring ? charge.recurringInterval ?? "semesterly" : null,
    // The first cycle is billed right here, so the nightly job must not bill it again.
    last_recurring_at: charge.recurring ? new Date().toISOString() : null,
  }).select().single();
  if (error?.code === "23505" && charge.requestKey) {
    const earlier = await service.from("payment_items").select("*").eq("id", charge.requestKey).eq("org_id", charge.orgId).maybeSingle();
    if (earlier.error) throw earlier.error;
    if (!earlier.data) throw error;
    const same = earlier.data.title === charge.title && Number(earlier.data.amount) === charge.amount
      && (earlier.data.due_date ?? null) === (charge.dueDate || null);
    // P0001: the message is written for the person, and dbError shows it.
    if (!same) {
      throw { code: "P0001", message: `Members were already charged $${Number(earlier.data.amount).toFixed(2)} for "${earlier.data.title}". Refresh to see it before charging again.` };
    }
    const given = await fetchAllRows<{ id: string }>(() => service.from("payments").select("id").eq("payment_item_id", charge.requestKey));
    if (given.error) throw given.error;
    if (given.data.length === 0 && members.length > 0) {
      throw { code: "P0001", message: "The first try is still finishing. Wait a moment and refresh." };
    }
    return { item: earlier.data as { id: string }, membersCharged: given.data.length, repeated: true };
  }
  if (error) throw error;
  const saved = item as { id: string };

  if (members.length > 0) {
    const { error: chargeError } = await service.from("payments").insert(members.map((m) => ({
      org_id: charge.orgId,
      member_id: m.id,
      payment_item_id: saved.id,
      amount: charge.amount,
      paid_amount: 0,
      status: "pending",
      due_date: charge.dueDate || null,
      late_fee: Math.max(0, charge.lateFee ?? 0),
    })));
    if (chargeError) {
      // Nobody has seen this charge yet; take it back so trying again starts clean.
      const undoCharges = await service.from("payments").delete().eq("payment_item_id", saved.id);
      const undoItem = undoCharges.error ? undoCharges : await service.from("payment_items").delete().eq("id", saved.id);
      if (undoItem.error) logError("payments.charge.undo", undoItem.error);
      throw chargeError;
    }
  }
  return { item: saved, membersCharged: members.length, repeated: false };
}
