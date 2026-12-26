import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { fetchAllRows } from "@/lib/supabase/paging";
import { createClient } from "@/lib/supabase/server";
import { requireAnyPermission } from "@/lib/finance-permissions";
import { buildFinanceLedger, normalizePaymentsForLedger, PAYMENT_SELECT, type PaymentWithItem } from "@/lib/budget-sync";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const denied = await requireAnyPermission(supabase, orgId, "manage_budget", "view_payments", "manage_payments");
  if (denied) return denied;

  const [paymentsRes, campaignsRes, reimbsRes] = await Promise.all([
    fetchAllRows<PaymentWithItem & { id: string }>(() => supabase.from("payments").select(PAYMENT_SELECT).eq("org_id", orgId)),
    fetchAllRows<{ id: string; raised_amount: number | null }>(() => supabase.from("philanthropy_campaigns").select("id, raised_amount").eq("org_id", orgId)),
    fetchAllRows<{ id: string; amount: number; status: string; category: string }>(() => supabase.from("reimbursements").select("id, amount, status, category").eq("org_id", orgId)),
  ]);

  const failed = paymentsRes.error ?? campaignsRes.error ?? reimbsRes.error;
  if (failed) return dbError(failed, { where: "GET /api/budget/ledger" });

  const philanthropyRaised = (campaignsRes.data ?? []).reduce(
    (s, c) => s + Number(c.raised_amount ?? 0),
    0,
  );

  const ledger = buildFinanceLedger(
    normalizePaymentsForLedger(paymentsRes.data ?? []),
    reimbsRes.data ?? [],
    philanthropyRaised,
  );

  return NextResponse.json({
    ledger,
    sources: {
      payments: "/payments",
      reimbursements: "/reimbursements",
      housing: "/housing",
    },
  });
}
