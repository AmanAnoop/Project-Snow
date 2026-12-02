import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { getMemberRole } from "@/lib/api-org-role";

/** Roles that may record an offline (cash / check) donation. Card donations go through /api/philanthropy/checkout. */
const DONATION_RECORDER_ROLES = ["owner", "president", "vice_president", "treasurer", "philanthropy_chair"];
const MAX_MANUAL_DONATION = 100_000;

export async function POST(request: Request) {
  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in as a chapter officer to record an offline donation" }, { status: 401 });

  const supabase = await createServiceClient();
  const body = await request.json();
  const { campaignId, amount, donorName, donorEmail, message, isAnonymous } = body;

  if (!campaignId || !Number.isFinite(Number(amount)) || Number(amount) <= 0 || Number(amount) > MAX_MANUAL_DONATION) {
    return NextResponse.json({ error: "campaignId and positive amount required" }, { status: 400 });
  }

  const { data: campaign } = await supabase
    .from("philanthropy_campaigns")
    .select("id, org_id, raised_amount, is_active")
    .eq("id", campaignId)
    .single();

  if (!campaign || !campaign.is_active) {
    return NextResponse.json({ error: "Campaign not found or inactive" }, { status: 404 });
  }

  const role = await getMemberRole(auth, user.id, campaign.org_id);
  if (!role || !DONATION_RECORDER_ROLES.includes(role)) {
    return NextResponse.json({ error: "Only chapter officers can record offline donations" }, { status: 403 });
  }

  const donationAmount = Math.round(Number(amount) * 100) / 100;

  const { data: donation, error } = await supabase.from("donations").insert({
    campaign_id: campaignId,
    org_id: campaign.org_id,
    donor_name: isAnonymous ? "Anonymous" : (donorName ?? "Guest"),
    donor_email: donorEmail ?? null,
    amount: donationAmount,
    message: message ?? null,
    is_anonymous: Boolean(isAnonymous),
  }).select().single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const newRaised = Number(campaign.raised_amount ?? 0) + donationAmount;
  await supabase
    .from("philanthropy_campaigns")
    .update({ raised_amount: newRaised })
    .eq("id", campaignId);

  return NextResponse.json({ donation, raisedAmount: newRaised }, { status: 201 });
}
