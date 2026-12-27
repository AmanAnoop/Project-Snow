import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/api/errors";
import { loadPlatformMoney } from "@/lib/finance-totals";
import { isPlatformAdminUser } from "@/lib/platform-admin";
import { getStoredFeatureFlags } from "@/lib/platform-feature-flags";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !isPlatformAdminUser(user)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const service = await createServiceClient();
  const [orgsRes, membersRes, eventsRes, profilesRes, money] = await Promise.all([
    service.from("organizations").select("id", { count: "exact", head: true }),
    service.from("member_profiles").select("id", { count: "exact", head: true }),
    service.from("events").select("id", { count: "exact", head: true }),
    service.from("profiles").select("id", { count: "exact", head: true }),
    loadPlatformMoney(service).catch((error: unknown) => ({ error })),
  ]);

  if ("error" in money) return dbError(money.error, { where: "platform-admin.stats.money" });

  const featureFlags = await getStoredFeatureFlags(service);

  return NextResponse.json({
    counts: {
      organizations: orgsRes.count ?? 0,
      members: membersRes.count ?? 0,
      events: eventsRes.count ?? 0,
      users: profilesRes.count ?? 0,
    },
    donationsRaised: money.donationsReceived,
    paymentsVolume: money.paymentsReceived,
    featureFlags,
  });
}
