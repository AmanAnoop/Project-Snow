import { NextResponse } from "next/server";
import { lateFeeDue } from "@/lib/payment-checkout";
import { createClient } from "@/lib/supabase/server";
import { triggerBudgetSyncForOrg } from "@/lib/budget-auto-sync";
import { forbidUnless, getMemberRole } from "@/lib/api-org-role";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, title, amount, category, dueDate, lateFee, recurring, recurringInterval } = await request.json();
  if (!orgId || !title || amount == null) {
    return NextResponse.json({ error: "orgId, title, and amount required" }, { status: 400 });
  }

  const role = await getMemberRole(supabase, user.id, String(orgId));
  const denied = forbidUnless(role, "manage_payments");
  if (denied) return denied;

  // Create payment item
  const { data: item, error: itemError } = await supabase.from("payment_items").insert({
    org_id: orgId,
    title,
    amount: parseFloat(amount),
    category: category ?? "dues",
    due_date: dueDate || null,
    recurring: Boolean(recurring),
    recurring_interval: recurring ? (recurringInterval ?? 'semesterly') : null,
    // The first cycle is billed right here, so the cron job must not bill it again.
    last_recurring_at: recurring ? new Date().toISOString() : null,
  }).select().single();

  if (itemError) return NextResponse.json({ error: itemError.message }, { status: 500 });

  // Assign to all active members
  const { data: members } = await supabase
    .from("member_profiles")
    .select("id")
    .eq("org_id", orgId)
    .in("membership_status", ["active", "new_member"]);

  if (members && members.length > 0) {
    const rows = members.map((m) => ({
      org_id: orgId,
      member_id: m.id,
      payment_item_id: item.id,
      amount: parseFloat(amount),
      paid_amount: 0,
      status: "pending",
      due_date: dueDate || null,
      late_fee: Math.max(0, parseFloat(String(lateFee ?? 0))),
    }));

    const { error: insertError } = await supabase.from("payments").insert(rows);
    if (insertError) return NextResponse.json({ error: insertError.message }, { status: 500 });
  }

  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: "charge_created",
    resource_type: "payment_items",
    resource_id: item.id,
    metadata: { title, amount, category, members_charged: members?.length ?? 0 },
  });

  void triggerBudgetSyncForOrg(orgId, user.id);

  return NextResponse.json({ success: true, item, membersCharged: members?.length ?? 0 }, { status: 201 });
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const orgId = searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const role = await getMemberRole(supabase, user.id, orgId);
  if (!role) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { data, error } = await supabase
    .from("payments")
    .select("*, payment_items(title, category, event_id), member_profiles(full_name, email, profile_photo_url)")
    .eq("org_id", orgId)
    .order("due_date");

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Same rule as Checkout (lib/payment-checkout): the list shows the late
  // fee only when it would actually be charged.
  const sanitized = (data ?? []).map((row) => (lateFeeDue(row) > 0 ? row : { ...row, late_fee: 0 }));

  return NextResponse.json(sanitized);
}
