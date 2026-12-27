import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { requireAnyPermission } from "@/lib/api-org-role";
import { getStoredFeatureFlags, resolveOrgFeatureFlags } from "@/lib/platform-feature-flags";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { donationReceipt } from "./receipt";

/** Recent gifts with their draft receipts (`fundraising`). Sends nothing. */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });
  const denied = await requireAnyPermission(supabase, orgId, ["manage_philanthropy"]);
  if (denied) return denied;

  const org = await supabase.from("organizations").select("name, settings, timezone").eq("id", orgId).maybeSingle();
  if (org.error || !org.data) return NextResponse.json({ on: false });
  const flags = await getStoredFeatureFlags(await createServiceClient());
  if (resolveOrgFeatureFlags(flags, [org.data.settings]).fundraising !== true) return NextResponse.json({ on: false });

  const [gifts, campaigns] = await Promise.all([
    supabase.rpc("donor_contacts", { p_org_id: orgId }),
    supabase.from("philanthropy_campaigns").select("id, title, beneficiary").eq("org_id", orgId),
  ]);
  if (gifts.error || campaigns.error) return dbError((gifts.error ?? campaigns.error)!, { where: "philanthropy.receipts" });
  const byId = new Map((campaigns.data ?? []).map((c) => [c.id, c]));

  return NextResponse.json({
    on: true,
    gifts: ((gifts.data ?? []) as Array<Record<string, unknown>>).slice(0, 50).map((g) => {
      const campaign = byId.get(g.campaign_id as string);
      return {
        id: g.donation_id,
        donorName: g.donor_name ?? "Guest",
        donorEmail: g.donor_email ?? null,
        amount: Number(g.amount),
        givenAt: g.created_at,
        receipt: donationReceipt({
          id: String(g.donation_id),
          chapter: org.data!.name,
          campaign: campaign?.title ?? "our fundraiser",
          beneficiary: campaign?.beneficiary,
          donorName: g.donor_name as string | null,
          amount: Number(g.amount),
          givenAt: String(g.created_at),
          timeZone: org.data!.timezone ?? "America/Chicago",
        }),
      };
    }),
  });
}
