import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { getMemberRole } from "@/lib/api-org-role";

/** Roles that may record an offline (cash / check) donation. Card donations go through /api/philanthropy/checkout. */
const DONATION_RECORDER_ROLES = ["owner", "president", "vice_president", "treasurer", "philanthropy_chair"];
const MAX_MANUAL_DONATION = 100_000;
const NOT_OPEN = {
  ended: "This campaign has ended, so it can't take new gifts.",
  scheduled: "This campaign hasn't started yet.",
};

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

  const { data: campaign, error: campaignError } = await supabase
    .from("philanthropy_campaigns")
    .select("id, org_id, is_active")
    .eq("id", campaignId)
    .maybeSingle();
  if (campaignError) return dbError(campaignError, { where: "philanthropy.donate.campaign" });

  if (!campaign || !campaign.is_active) {
    return NextResponse.json({ error: "Campaign not found or inactive" }, { status: 404 });
  }

  const role = await getMemberRole(auth, user.id, campaign.org_id);
  if (!role || !DONATION_RECORDER_ROLES.includes(role)) {
    return NextResponse.json({ error: "Only chapter officers can record offline donations" }, { status: 403 });
  }

  // The database saves the gift and the new total together, and checks the campaign's dates.
  const { data, error } = await supabase.rpc("record_offline_donation", {
    p_org: campaign.org_id,
    p_campaign: campaign.id,
    p_recorded_by: user.id,
    p_amount: Number(amount),
    p_donor_name: donorName ?? null,
    p_donor_email: donorEmail ?? null,
    p_message: message ?? null,
    p_anonymous: Boolean(isAnonymous),
  });
  if (error) return dbError(error, { where: "philanthropy.donate", fallback: "The gift wasn't recorded. Try again." });

  const saved = data as { status: "recorded"; donation_id: string; raised: number } | { status: keyof typeof NOT_OPEN };
  if (saved.status !== "recorded") return NextResponse.json({ error: NOT_OPEN[saved.status] }, { status: 409 });
  return NextResponse.json({ donationId: saved.donation_id, raisedAmount: Number(saved.raised) }, { status: 201 });
}
