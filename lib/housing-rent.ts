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
 * category housing). The schedule is `planRentCharges` (lib/housing-charges.ts);
 * the unique index from migration 087 (assignment + period) makes this safe to
 * run again: periods already charged are skipped, and a race on the same stay
 * loses quietly. A member's other stays are checked here, in code, before
 * charging (see planRentCharges), not by the index.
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

  const assignments: AssignmentForRent[] = ((rows ?? []) as AssignmentRow[]).map((a) => {
    const room = Array.isArray(a.housing_rooms) ? a.housing_rooms[0] : a.housing_rooms;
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

  // Every rent charge these members already have, on any of their stays, so a
  // move made after rent was posted doesn't charge the same month twice.
  // Semester charges have their own key; a short run (the daily one) also looks
  // for semesters that started on the first of a month in the year before.
  const months = monthsBetween(term.start, term.end);
  const semesterKeys = new Set([semesterPeriodKey(term)]);
  if (months.length < 3) {
    const [y, m] = term.start.split("-").map(Number);
    for (let back = 0; back < 12; back += 1) {
      const d = new Date(Date.UTC(y, m - 1 - back, 1));
      semesterKeys.add(semesterPeriodKey({ start: d.toISOString().slice(0, 10) }));
    }
  }
  const periods = [...months, ...semesterKeys];
  const { data: existingRows, error: existingError } = await fetchAllRows<{
    id: string; housing_assignment_id: string | null; rent_period: string | null; member_id: string; amount: number | null;
  }>(() =>
    charges
      .from("payments")
      .select("id, housing_assignment_id, rent_period, member_id, amount")
      .eq("org_id", orgId)
      .in("rent_period", periods)
      .in("member_id", [...new Set(assignments.map((a) => a.memberId))]));
  // Without this list a move could be charged twice, so stop rather than guess.
  if (existingError) return { ...empty, failed: 1, message: "Couldn't check the rent already posted. Try again." };
  const posted = existingRows ?? [];
  const existing = new Set(posted.map((p) => `${p.housing_assignment_id}|${p.rent_period}`));
  const chargedForMember = new Map<string, string>();
  const semesterAmounts = new Map<string, number>();
  for (const p of posted) {
    if (p.rent_period?.startsWith("term:") && p.amount != null) semesterAmounts.set(`${p.member_id}|${p.rent_period}`, Number(p.amount));
    if (!p.rent_period) continue;
    const key = `${p.member_id}|${p.rent_period}`;
    // A charge whose room was removed (assignment gone) still counts as charged.
    if (p.housing_assignment_id) chargedForMember.set(key, String(p.housing_assignment_id));
    else if (!chargedForMember.has(key)) chargedForMember.set(key, "");
  }

  const fullPlan = planRentCharges(assignments, term, { defaultDueDay: orgDueDay, existing, chargedForMember, semesterAmounts });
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

  const { data: inserted, error: insertError } = await charges
    .from("payments")
    .upsert(
      plan.charges.map((c) => ({
        org_id: orgId,
        member_id: c.memberId,
        payment_item_id: itemId,
        amount: c.amount,
        paid_amount: 0,
        status: "pending",
        due_date: c.dueDate,
        notes: `Rent: ${c.note}`,
        housing_assignment_id: c.assignmentId,
        rent_period: c.period,
      })),
      { onConflict: "housing_assignment_id,rent_period", ignoreDuplicates: true },
    )
    .select("id");

  const created = insertError ? 0 : (inserted ?? []).length;
  const raced = insertError ? 0 : plan.charges.length - created;
  const failed = insertError ? plan.charges.length : 0;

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

  const skipped = plan.alreadyCharged + raced;
  return {
    created,
    skipped,
    failed,
    planned: plan.charges,
    notCharged: plan.skipped,
    message: failed > 0
      ? "Couldn't create the rent charges. Try again."
      : `Created ${created} rent charge(s) for ${term.label}.${skipped > 0 ? ` ${skipped} already posted.` : ""}`,
  };
}
