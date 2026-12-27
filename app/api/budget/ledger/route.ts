import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { requireAnyPermission } from "@/lib/finance-permissions";
import { loadMoneyLedger } from "@/lib/finance-totals";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const denied = await requireAnyPermission(supabase, orgId, "manage_budget", "view_payments", "manage_payments");
  if (denied) return denied;

  let ledger;
  try {
    ledger = await loadMoneyLedger(supabase, orgId);
  } catch (err) {
    return dbError(err, { where: "GET /api/budget/ledger" });
  }

  return NextResponse.json({
    ledger,
    sources: {
      payments: "/payments",
      reimbursements: "/reimbursements",
      housing: "/housing",
    },
  });
}
