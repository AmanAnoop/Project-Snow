import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { canManageStripeConnect } from "@/lib/finance-access";
import { isStripeConnectEnabled } from "@/lib/stripe-connect";
import { syncOrgStripeConnectSettings } from "@/lib/stripe-connect-sync";

export async function POST(request: Request) {
  if (!isStripeConnectEnabled()) {
    return NextResponse.json({ error: "Stripe Connect not enabled" }, { status: 503 });
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId } = await request.json();
  if (!orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });

  const { data: membership } = await supabase
    .from("org_members")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .neq("status", "removed")
    .maybeSingle();
  if (!membership || !canManageStripeConnect(String(membership.role))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data: org } = await supabase
    .from("organizations")
    .select("stripe_account_id")
    .eq("id", orgId)
    .single();

  if (!org?.stripe_account_id) {
    return NextResponse.json({ error: "No Stripe account linked" }, { status: 400 });
  }

  const status = // Stripe status in settings is protected from user sessions by a database
  // trigger; the caller's role was verified above.
  await syncOrgStripeConnectSettings(await createServiceClient(), orgId, org.stripe_account_id);

  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: "stripe_connect_synced",
    resource_type: "organizations",
    resource_id: orgId,
    metadata: status,
  });

  return NextResponse.json({
    ok: true,
    chargesEnabled: status.chargesEnabled,
    detailsSubmitted: status.detailsSubmitted,
  });
}
