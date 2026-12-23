import { NextResponse } from "next/server";
import { logError } from "@/lib/api/errors";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import { comparePayments } from "@/lib/payments/compare";
import { loadPaymentProvider } from "@/lib/payments/provider";
import { createServiceClient } from "@/lib/supabase/server";

/** Runs once a night. Compares card payments with the provider; see lib/payments/compare.ts. */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const provider = await loadPaymentProvider();
    if (!provider) return NextResponse.json({ skipped: "Card payments are not set up." });
    const result = await comparePayments(await createServiceClient(), provider);
    return NextResponse.json(result, { status: result.failed > 0 ? 500 : 200 });
  } catch (err) {
    logError("payments.nightly", err);
    return NextResponse.json({ error: "The comparison did not finish." }, { status: 500 });
  }
}
