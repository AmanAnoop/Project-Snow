import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import { createClient } from "@supabase/supabase-js";

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase service credentials missing");
  return createClient(url, key);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Minimum days between two billing cycles of a recurring charge. */
const INTERVAL_DAYS: Record<string, number> = {
  weekly: 7,
  monthly: 30,
  semesterly: 120,
  annually: 365,
};

function isCycleDue(interval: string | null, lastBilledIso: string | null, now = new Date()): boolean {
  // No baseline at all: never bill blind.
  if (!lastBilledIso) return false;
  const days = INTERVAL_DAYS[interval ?? "semesterly"] ?? INTERVAL_DAYS.semesterly;
  return now.getTime() - new Date(lastBilledIso).getTime() >= days * DAY_MS;
}

export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getServiceClient();
  const { data: items, error } = await supabase
    .from("payment_items")
    .select("id, org_id, title, amount, category, due_date, recurring_interval, last_recurring_at, created_at")
    .eq("recurring", true);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  let generated = 0;

  for (const item of items ?? []) {
    // Items created before last_recurring_at was recorded were first billed
    // when they were created, so that is their baseline.
    const lastBilled = item.last_recurring_at ?? item.created_at ?? null;
    if (!isCycleDue(item.recurring_interval, lastBilled)) continue;

    // Claim the cycle before inserting charges: if two runs overlap, only the
    // one whose update matches the previous value bills.
    const claimedAt = new Date().toISOString();
    let claim = supabase.from("payment_items").update({ last_recurring_at: claimedAt }).eq("id", item.id);
    claim = item.last_recurring_at
      ? claim.eq("last_recurring_at", item.last_recurring_at)
      : claim.is("last_recurring_at", null);
    const { data: claimed } = await claim.select("id");
    if (!claimed?.length) continue;

    const { data: members } = await supabase
      .from("member_profiles")
      .select("id")
      .eq("org_id", item.org_id)
      .in("membership_status", ["active", "new_member"]);

    if (!members?.length) continue;

    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 30);

    const rows = members.map((m) => ({
      org_id: item.org_id,
      member_id: m.id,
      payment_item_id: item.id,
      amount: Number(item.amount),
      paid_amount: 0,
      status: "pending" as const,
      due_date: dueDate.toISOString().slice(0, 10),
    }));

    const { error: insertErr } = await supabase.from("payments").insert(rows);
    if (insertErr) {
      // Give the cycle back so the next run retries it.
      await supabase
        .from("payment_items")
        .update({ last_recurring_at: item.last_recurring_at })
        .eq("id", item.id)
        .eq("last_recurring_at", claimedAt);
      console.error("[cron:recurring-dues]", item.id, insertErr.message);
      continue;
    }

    generated += rows.length;
  }

  return NextResponse.json({
    generated,
    itemsProcessed: items?.length ?? 0,
    at: new Date().toISOString(),
  });
}
