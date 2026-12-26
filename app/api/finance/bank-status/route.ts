import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { requires } from "@/lib/finance-permissions";
import { BANK_SYNC_OFF, isBankSyncOn } from "@/lib/plaid";

export const GET = orgRoute({ query: z.object({ org_id: uuid }), authorize: requires("manage_payments") }, async ({ supabase, orgId }) => {
  if (!isBankSyncOn()) {
    return NextResponse.json({
      plaidConfigured: false, connected: false, status: "off", message: BANK_SYNC_OFF,
      institutionName: null, lastSyncedAt: null, balanceCurrent: null, needsReconnect: false,
    });
  }
  const { data: settings, error } = await supabase.from("finance_org_settings")
    .select("plaid_status, plaid_institution_name, plaid_last_synced_at, plaid_balance_current").eq("org_id", orgId).maybeSingle();
  if (error) throw error;
  const status = settings?.plaid_status ?? "disconnected";
  return NextResponse.json({
    plaidConfigured: true,
    connected: status === "connected",
    status,
    institutionName: settings?.plaid_institution_name ?? null,
    lastSyncedAt: settings?.plaid_last_synced_at ?? null,
    balanceCurrent: settings?.plaid_balance_current ?? null,
    needsReconnect: status === "expired" || status === "error",
  });
});
