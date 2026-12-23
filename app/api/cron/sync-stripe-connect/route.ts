import { cronJob, collectPages } from "@/lib/cron-auth";
import { isStripeConnectEnabled } from "@/lib/stripe-connect";
import { syncOrgStripeConnectSettings } from "@/lib/stripe-connect-sync";

export const GET = cronJob("sync-stripe-connect", async (supabase) => {

  if (!isStripeConnectEnabled()) {
    return { skipped: true, reason: "Stripe Connect disabled" };
  }

  const orgs = await collectPages((first, last) => supabase
    .from("organizations")
    .select("id, stripe_account_id")
    .not("stripe_account_id", "is", null).order("id").range(first, last));


  let synced = 0;
  let failures = 0;

  for (const org of orgs ?? []) {
    try {
      await syncOrgStripeConnectSettings(supabase, org.id, org.stripe_account_id as string);
      synced += 1;
    } catch {
      failures += 1;
    }
  }

  if (failures) throw new Error("Some accounts could not be checked");
  return {
    synced,
    total: orgs?.length ?? 0,
    failures,
  };
});
