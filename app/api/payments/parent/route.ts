import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, publicRoute } from "@/lib/api/org-route";
import {
  computeCheckoutAmount,
  timeZoneFromPayment,
  memberEmailFromPayment,
  orgNameFromPayment,
  paymentItemTitle,
  type PaymentCheckoutRow,
} from "@/lib/payment-checkout";
import { openDuesCheckout } from "@/lib/payments/checkout";
import { loadPaymentProvider } from "@/lib/payments/provider";
import { loadCardPaymentStatus } from "@/lib/payments/switch";
import { createServiceClient } from "@/lib/supabase/server";

const token = z.string().min(1).max(200);
const NOT_FOUND = "This payment link doesn't work anymore. Ask for a new one.";

function memberFirstName(row: PaymentCheckoutRow): string | undefined {
  const mp = Array.isArray(row.member_profiles) ? row.member_profiles[0] : row.member_profiles;
  return mp?.full_name?.split(" ")[0];
}

/** What a parent sees. The link itself is the key; it shows one charge and nothing else. */
export const GET = publicRoute(
  { name: "parent-pay-view", limit: { limit: 30, windowMs: 60_000 }, query: z.object({ token }) },
  async ({ query }) => {
    const service = await createServiceClient();
    const { data, error } = await service.from("payments")
      .select("id, org_id, amount, paid_amount, status, due_date, late_fee, payment_items(title), member_profiles(full_name), organizations(name, timezone)")
      .eq("parent_pay_token", query.token).maybeSingle();
    if (error) throw error;
    if (!data) return jsonError(NOT_FOUND, 404);

    const row = data as unknown as PaymentCheckoutRow;
    const who = { orgName: orgNameFromPayment(row), memberName: memberFirstName(row) };
    if (row.status === "paid") {
      const { data: receipt, error: receiptError } = await service.from("payment_receipts")
        .select("receipt_number, amount_cents, method, mode, charge_title, created_at")
        .eq("payment_id", row.id).eq("kind", "payment").eq("status", "cleared")
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (receiptError) throw receiptError;
      return NextResponse.json({ paid: true, ...who, receipt });
    }

    const [cards, processing] = await Promise.all([
      loadCardPaymentStatus(row.org_id),
      service.from("payment_checkouts").select("id").eq("payment_id", row.id).eq("status", "processing").maybeSingle(),
    ]);
    if (processing.error) throw processing.error;
    return NextResponse.json({
      paid: false,
      processing: Boolean(processing.data),
      ...who,
      paymentId: row.id,
      title: paymentItemTitle(row),
      amount: Number(row.amount),
      paidAmount: Number(row.paid_amount),
      checkoutAmount: computeCheckoutAmount(row, timeZoneFromPayment(row)),
      dueDate: row.due_date,
      status: row.status,
      canPayByCard: cards.canPay,
      testMode: cards.mode === "test",
    });
  },
);

export const POST = publicRoute(
  {
    name: "parent-pay-checkout",
    limit: { limit: 10, windowMs: 60_000 },
    body: z.object({ token, email: z.string().trim().email().optional().or(z.literal("")) }),
  },
  async ({ request, body }) => {
    const service = await createServiceClient();
    const { data, error } = await service.from("payments")
      .select("id, member_profiles(full_name, email)").eq("parent_pay_token", body.token).maybeSingle();
    if (error) throw error;
    if (!data) return jsonError(NOT_FOUND, 404);
    const result = await openDuesCheckout(service, await loadPaymentProvider(), {
      paymentId: data.id,
      email: body.email || memberEmailFromPayment(data as unknown as PaymentCheckoutRow),
      // A parent has no account, so they come back to this page, not /payments.
      returnPath: `/pay/${encodeURIComponent(body.token)}`,
      origin: new URL(request.url).origin,
    });
    return result.ok ? NextResponse.json({ url: result.url }) : jsonError(result.error, result.status, { code: result.code });
  },
);
