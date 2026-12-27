import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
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
  /** The charge the person was told was just made, when they said to charge again anyway. */
  againAfter?: string;
}

export type ChargeResult =
  | { result: "charged" | "repeated"; item: { id: string } & Record<string, unknown>; members: number }
  /** Nobody was charged: the number of members isn't the one that was shown. */
  | { result: "count_changed"; members: number }
  /** Nobody was charged: the same name, amount and due date was charged minutes ago, as `item_id`. */
  | { result: "just_charged"; item_id: string };

/** How many members a new charge would go to. charge_members counts again with the same rule. */
export async function countMembersToCharge(service: SupabaseClient, orgId: string): Promise<number> {
  const members = await fetchAllRows<{ id: string }>(() =>
    service.from("member_profiles").select("id").eq("org_id", orgId).in("membership_status", ["active", "new_member"]));
  if (members.error) throw members.error;
  return members.data.length;
}

/**
 * Adds one charge for every active member, all of them or none. The database
 * looks for the same charge, counts and charges in one step, one at a time for
 * each chapter (370), and checks that this person may charge members.
 */
export async function chargeActiveMembers(supabase: SupabaseClient, charge: NewCharge): Promise<ChargeResult> {
  const { data, error } = await supabase.rpc("charge_members", {
    // The form's key is the charge's own id, so the second copy can't be saved.
    p_id: charge.requestKey ?? crypto.randomUUID(),
    p_org_id: charge.orgId,
    p_title: charge.title,
    p_amount: charge.amount,
    p_category: charge.category ?? "dues",
    p_due_date: charge.dueDate || null,
    p_late_fee: charge.lateFee ?? 0,
    p_recurring_interval: charge.recurring ? charge.recurringInterval ?? "semesterly" : null,
    p_expected_count: charge.expectedCount ?? null,
    p_again_after: charge.againAfter ?? null,
  });
  if (error) throw error;
  return data as ChargeResult;
}

/** What to tell someone when the same charge was just made. */
export const justChargedMessage = (charge: Pick<NewCharge, "title" | "amount">) =>
  `Members were charged $${charge.amount.toFixed(2)} for "${charge.title}" a few minutes ago. Nobody was charged again.`;
