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
}

/**
 * Adds one charge for every active member, all of them or none. The caller has
 * already checked that this person may charge members.
 */
export async function chargeActiveMembers(
  service: SupabaseClient,
  charge: NewCharge,
): Promise<{ item: { id: string } & Record<string, unknown>; membersCharged: number; repeated: boolean }> {
  const members = await fetchAllRows<{ id: string }>(() =>
    service.from("member_profiles").select("id").eq("org_id", charge.orgId).in("membership_status", ["active", "new_member"]));
  if (members.error) throw members.error;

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
    if (given.data.length === 0 && members.data.length > 0) {
      throw { code: "P0001", message: "The first try is still finishing. Wait a moment and refresh." };
    }
    return { item: earlier.data as { id: string }, membersCharged: given.data.length, repeated: true };
  }
  if (error) throw error;
  const saved = item as { id: string };

  if (members.data.length > 0) {
    const { error: chargeError } = await service.from("payments").insert(members.data.map((m) => ({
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
  return { item: saved, membersCharged: members.data.length, repeated: false };
}
