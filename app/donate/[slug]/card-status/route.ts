import { NextResponse } from "next/server";
import { loadCardPaymentStatus } from "@/lib/payments/switch";
import { limitPublicRequest } from "@/lib/rate-limit";
import { createServiceClient } from "@/lib/supabase/server";

/** For the public page: may the chapter behind this campaign take a card gift? Yes or no, nothing else. */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const limited = limitPublicRequest(request, "donate-card-status", { limit: 60, windowMs: 60_000 });
  if (limited) return limited;
  const { slug } = await params;
  const service = await createServiceClient();
  const { data: campaign } = await service
    .from("philanthropy_campaigns")
    .select("org_id")
    .eq("public_page_slug", slug)
    .eq("is_active", true)
    .maybeSingle();
  const canPay = campaign ? (await loadCardPaymentStatus(String(campaign.org_id))).canPay : false;
  return NextResponse.json({ canPay });
}
