import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createPhilanthropyCheckout, DonationRefusedError } from "@/lib/stripe";
import { requireChapterStripeForCheckout } from "@/lib/stripe-connect-guard";
import { createServiceClient } from "@/lib/supabase/server";
import { isStripeConfigured } from "@/lib/integrations";
import { limitPublicRequest } from "@/lib/rate-limit";

export async function POST(request: Request) {
  const limited = limitPublicRequest(request, "donate-checkout", { limit: 10, windowMs: 60_000 });
  if (limited) return limited;
  if (!isStripeConfigured()) {
    return NextResponse.json({ error: "Stripe is not configured" }, { status: 503 });
  }

  const supabase = await createServiceClient();
  const body = await request.json();
  const { campaignId, amount, donorName, donorEmail, message, isAnonymous } = body;

  if (!campaignId || !Number.isFinite(Number(amount)) || Number(amount) < 1 || Number(amount) > 100_000) {
    return NextResponse.json({ error: "campaignId and an amount between $1 and $100,000 required" }, { status: 400 });
  }

  const { data: campaign } = await supabase
    .from("philanthropy_campaigns")
    .select("id, org_id, title, is_active, public_page_slug")
    .eq("id", campaignId)
    .single();

  if (!campaign?.is_active || !campaign.public_page_slug) {
    return NextResponse.json({ error: "Campaign not found or inactive" }, { status: 404 });
  }

  try {
    const connect = await requireChapterStripeForCheckout(supabase, campaign.org_id);
    if (!connect.ok) {
      return NextResponse.json({ error: connect.error, code: "stripe_connect_required" }, { status: 403 });
    }

    const session = await createPhilanthropyCheckout({
      campaignId: campaign.id,
      orgId: campaign.org_id,
      campaignTitle: campaign.title,
      amount: Number(amount),
      slug: campaign.public_page_slug,
      donorName,
      donorEmail,
      message,
      isAnonymous: Boolean(isAnonymous),
      connectedAccountId: connect.accountId,
    });

    if (!session.url) {
      return NextResponse.json({ error: "Could not create checkout session" }, { status: 500 });
    }

    return NextResponse.json({ url: session.url });
  } catch (err: unknown) {
    if (err instanceof DonationRefusedError) return NextResponse.json({ error: err.message }, { status: 409 });
    return dbError(err, { where: "philanthropy.checkout", fallback: "The payment page didn't open. Nothing was charged. Try again." });
  }
}
