import type { SupabaseClient } from "@supabase/supabase-js";
import { triggerBudgetSyncForOrg } from "@/lib/budget-auto-sync";
import { canManageHousing } from "@/lib/housing-access";
import { createServiceClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/paging";
import {
  monthsBetween,
  planRentCharges,
  semesterPeriodKey,
  type AssignmentForRent,
  type PlannedCharge,
  type RentPeriod,
  type SkippedAssignment,
  type Term,
} from "@/lib/housing-charges";

/**
 * Rent charges from room assignments into `payments` (item "Housing rent",
 * category housing). The schedule is `planRentCharges` (lib/housing-charges.ts).
 * Each charge is saved with the months it covers, and `post_housing_rent`
 * (migration 288) writes only charges whose months are still free, so running
 * this again, or two runs at once, never charges a member twice for a month.
 */

export const HOUSING_RENT_ITEM_TITLE = "Housing rent";

export interface RentChargeResult {
  created: number;
  skipped: number;
  failed: number;
  message: string;
  planned: PlannedCharge[];
  notCharged: SkippedAssignment[];
}

interface RentChargeOptions {
  term: Term;
  actorId?: string | null;
  /** Cron: only monthly assignments whose due day (or the org's) is this day. */
  filterDueDay?: number;
  /** Plan only; write nothing. */
  preview?: boolean;
}

type AssignmentRow = {
  id: string;
  member_id: string;
  room_id: string;
  move_in: string | null;
  move_out: string | null;
  rent_amount: number | null;
  rent_period: string | null;
  rent_due_day: number | null;
  housing_rooms: { room_number: string; monthly_rent: number | null; org_id: string } | Array<{ room_number: string; monthly_rent: number | null; org_id: string }> | null;
};

async function findOrCreateRentItem(supabase: SupabaseClient, orgId: string): Promise<string | null> {
  const { data: existing } = await supabase
    .from("payment_items")
    .select("id")
    .eq("org_id", orgId)
    .eq("category", "housing")
    .eq("title", HOUSING_RENT_ITEM_TITLE)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (existing?.id) return String(existing.id);
  const { data: created, error } = await supabase
    .from("payment_items")
    .insert({
      org_id: orgId,
      title: HOUSING_RENT_ITEM_TITLE,
      description: "Rent charged from room assignments (Housing page).",
      category: "housing",
      amount: 0,
    })
    .select("id")
    .single();
  if (error || !created) return null;
  return String(created.id);
}

/** A current member whose role may post rent. */
async function mayPostRent(supabase: SupabaseClient, orgId: string, userId: string): Promise<boolean> {
  const { data } = await supabase
    .from("org_members")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .not("status", "in", "(removed,pending_invite,suspended)")
    .maybeSingle();
  return Boolean(data?.role) && canManageHousing(String(data?.role));
}

/**
 * `supabase` is the caller's own session, or the service client for the
 * scheduled run. With an `actorId` the person's role is checked here and the
 * charges are then written by the server, because only finance officers may
 * write charges from their own session (migration 096).
 */
export async function createHousingRentCharges(
  supabase: SupabaseClient,
  orgId: string,
  options: RentChargeOptions,
): Promise<RentChargeResult> {
  const { term } = options;
  const empty = { created: 0, skipped: 0, failed: 0, planned: [], notCharged: [] };
  if (options.actorId && !(await mayPostRent(supabase, orgId, options.actorId))) {
    return { ...empty, failed: 1, message: "Only housing and finance officers can post rent." };
  }
  const charges: SupabaseClient = options.actorId ? await createServiceClient() : supabase;

  const { data: org } = await supabase.from("organizations").select("settings").eq("id", orgId).maybeSingle();
  const settings = (org?.settings ?? {}) as Record<string, unknown>;
  const rentCfg = (settings.housing_rent ?? {}) as Record<string, unknown>;
  const orgDueDay = Number(rentCfg.due_day ?? 1);

  const { data: rows, error } = await supabase
    .from("housing_assignments")
    .select("id, member_id, room_id, move_in, move_out, rent_amount, rent_period, rent_due_day, housing_rooms!inner(room_number, monthly_rent, org_id)")
    .eq("housing_rooms.org_id", orgId)
    .or(`move_out.is.null,move_out.gte.${term.start}`);

  if (error) return { ...empty, failed: 1, message: "Couldn't load room assignments" };

  /** What each stay was when its rent was planned. The database posts a charge only if it still is. */
  const seen = new Map<string, Record<string, unknown>>();
  const assignments: AssignmentForRent[] = ((rows ?? []) as AssignmentRow[]).map((a) => {
    const room = Array.isArray(a.housing_rooms) ? a.housing_rooms[0] : a.housing_rooms;
    seen.set(String(a.id), {
      room_id: a.room_id, move_in: a.move_in, move_out: a.move_out, rent_amount: a.rent_amount, rent_period: a.rent_period,
      room_rent: room?.monthly_rent ?? null,
    });
    return {
      id: String(a.id),
      memberId: String(a.member_id),
      roomNumber: room?.room_number ?? null,
      moveIn: a.move_in,
      moveOut: a.move_out,
      rentAmount: a.rent_amount != null ? Number(a.rent_amount) : null,
      roomRent: room?.monthly_rent != null ? Number(room.monthly_rent) : null,
      rentPeriod: (a.rent_period === "semester" ? "semester" : "monthly") as RentPeriod,
      rentDueDay: a.rent_due_day,
    };
  });

  // The scheduled run charges only monthly stays due today, but it plans with
  // every stay, so a member's other room that month still counts.
  const dueToday = options.filterDueDay == null
    ? null
    : new Set(assignments
      .filter((a) => a.rentPeriod === "monthly" && Math.min(28, Math.max(1, a.rentDueDay ?? orgDueDay)) === options.filterDueDay)
      .map((a) => a.id));
  if (assignments.length === 0 || dueToday?.size === 0) {
    return { ...empty, message: "No room assignments to charge for this period." };
  }

  // What these members are already charged for, on any of their stays: the charges
  // of this term, and the months saved with every rent charge.
  const months = monthsBetween(term.start, term.end);
  const memberIds = [...new Set(assignments.map((a) => a.memberId))];
  const [postedRes, monthsRes, checksRes] = await Promise.all([
    fetchAllRows<{ id: string; housing_assignment_id: string | null; rent_period: string | null }>(() =>
      charges
        .from("payments")
        .select("id, housing_assignment_id, rent_period")
        .eq("org_id", orgId)
        .in("rent_period", [...months, semesterPeriodKey(term)])
        .in("member_id", memberIds)),
    fetchAllRows<{ id: string; member_id: string; month: string; payments: { housing_assignment_id: string | null } | Array<{ housing_assignment_id: string | null }> | null }>(() =>
      charges
        .from("housing_rent_months")
        .select("id, member_id, month, payments(housing_assignment_id)")
        .eq("org_id", orgId)
        .in("month", months)
        .in("member_id", memberIds)),
    // Older semester charges whose months a person still has to confirm (migration 296).
    fetchAllRows<{ payment_id: string; first_month: string; last_month: string; payments: { member_id: string | null } | Array<{ member_id: string | null }> | null }>(() =>
      charges
        .from("housing_rent_checks")
        .select("payment_id, first_month, last_month, payments(member_id)")
        .eq("org_id", orgId)
        .is("confirmed_at", null), { key: "payment_id" }),
  ]);
  // Without these lists the plan could promise a month twice, so stop rather than guess.
  if (postedRes.error || monthsRes.error || checksRes.error) return { ...empty, failed: 1, message: "Couldn't check the rent already posted. Try again." };
  const posted = postedRes.data ?? [];
  const existing = new Set(posted.map((p) => `${p.housing_assignment_id}|${p.rent_period}`));
  const chargedMonths = new Map((monthsRes.data ?? []).map((row) => {
    const payment = Array.isArray(row.payments) ? row.payments[0] : row.payments;
    return [`${row.member_id}|${row.month}`, String(payment?.housing_assignment_id ?? "")];
  }));

  const waiting = (checksRes.data ?? []).map((row) => ({
    member: String((Array.isArray(row.payments) ? row.payments[0] : row.payments)?.member_id ?? ""),
    first: row.first_month,
    last: row.last_month,
  }));
  const unconfirmed = (memberId: string, month: string) =>
    waiting.some((w) => w.member === memberId && month >= w.first && month <= w.last);

  const fullPlan = planRentCharges(assignments, term, { defaultDueDay: orgDueDay, existing, chargedMonths, unconfirmed });
  const plan = dueToday == null ? fullPlan : {
    charges: fullPlan.charges.filter((c) => dueToday.has(c.assignmentId)),
    skipped: fullPlan.skipped.filter((x) => dueToday.has(x.assignmentId)),
    alreadyCharged: posted.filter((p) => p.housing_assignment_id && dueToday.has(p.housing_assignment_id)).length,
  };
  if (options.preview) {
    return {
      created: 0,
      skipped: plan.alreadyCharged,
      failed: 0,
      planned: plan.charges,
      notCharged: plan.skipped,
      message: `${plan.charges.length} charge(s) would be created for ${term.label}.`,
    };
  }
  if (plan.charges.length === 0) {
    return {
      ...empty,
      skipped: plan.alreadyCharged,
      notCharged: plan.skipped,
      message: plan.alreadyCharged > 0
        ? `Rent for ${term.label} is already posted for everyone assigned.`
        : "No rent to charge (check rent amounts and move-in dates).",
    };
  }

  const itemId = await findOrCreateRentItem(charges, orgId);
  if (!itemId) return { ...empty, failed: plan.charges.length, message: "Couldn't create the Housing rent payment item." };

  const { data: result, error: postError } = await charges.rpc("post_housing_rent", {
    p_org_id: orgId,
    p_item_id: itemId,
    p_charges: plan.charges.map((c) => ({
      member_id: c.memberId,
      assignment_id: c.assignmentId,
      period: c.period,
      months: c.months,
      amount: c.amount,
      due_date: c.dueDate,
      notes: `Rent: ${c.note}`,
      seen: seen.get(c.assignmentId) ?? null,
    })),
  });
  if (postError) console.error("[housing-rent] not posted", postError.code);
  const written = result as { created: number; skipped: number; changed?: number } | null;
  const created = postError ? 0 : written?.created ?? 0;
  // Left out: a month someone else charged first, or a room that changed since the plan.
  const raced = postError ? 0 : (written?.skipped ?? 0) + (written?.changed ?? 0);
  const failed = postError ? plan.charges.length : 0;

  if (options.actorId) {
    await supabase.from("audit_logs").insert({
      org_id: orgId,
      actor_id: options.actorId,
      action: "housing_rent_charges_created",
      resource_type: "payments",
      metadata: { created, skipped: plan.alreadyCharged + raced, failed, term },
    });
  }

  if (created > 0) void triggerBudgetSyncForOrg(orgId, options.actorId ?? undefined);

  // Someone posted rent or changed a room for the same people at the same moment.
  // Plan again, so a charge that was left out isn't lost.
  const after = raced > 0 ? await createHousingRentCharges(supabase, orgId, { ...options, preview: true }) : null;
  const left = after && !after.failed ? after.planned.length : 0;
  // What the other run left for an officer to charge by hand.
  const known = new Set(plan.skipped.map((x) => `${x.assignmentId}|${x.reason}`));
  const byHand = (after?.failed ? [] : after?.notCharged ?? []).filter((x) => /by hand$|confirmed first$/.test(x.reason) && !known.has(`${x.assignmentId}|${x.reason}`));
  const alreadyPosted = Math.max(0, plan.alreadyCharged + raced - left - byHand.length);
  const sentences = [`Created ${created} rent charge(s) for ${term.label}.`];
  if (alreadyPosted > 0) sentences.push(`${alreadyPosted} already posted.`);
  if (left > 0) sentences.push(`${left} still to charge, because rent or a room changed at the same moment. Preview and post again.`);
  for (const { reason } of byHand.slice(0, 3)) sentences.push(`Not charged: ${reason}.`);
  if (byHand.length > 3) sentences.push(`${byHand.length - 3} more to charge by hand. Preview to see them.`);
  if (after?.failed) sentences.push("Rent or a room changed at the same moment. Preview again to see if anything is left.");
  return {
    created,
    skipped: plan.alreadyCharged + raced,
    failed,
    planned: plan.charges,
    notCharged: after && !after.failed ? after.notCharged : plan.skipped,
    message: failed > 0 ? "Couldn't create the rent charges. Try again." : sentences.join(" "),
  };
}
