import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadActiveMembershipServer } from "@/lib/active-org-membership-server";
import { loadHealthScoreForOrg } from "@/lib/health-data";
import { HealthPageClient } from "@/components/health/health-page-client";
import type { HealthMetricKey } from "@/lib/health-score";

export const metadata = { title: "Health Score" };
export const dynamic = "force-dynamic";

export default async function HealthPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/onboarding");

  const membership = await loadActiveMembershipServer(user.id);
  if (!membership) redirect("/onboarding");

  const result = await loadHealthScoreForOrg(supabase, membership.orgId, user.id);
  // Shows the error screen. "Not enough data yet" would be untrue.
  if ("error" in result) throw new Error(`[health] ${result.error}`);

  return (
    <HealthPageClient
      key={membership.orgId}
      orgId={membership.orgId}
      initial={{
        composite: result.composite,
        metricsUsed: result.metricsUsed,
        metricsTotal: result.metricsTotal,
        partial: result.partial,
        meta: result.meta as Partial<Record<HealthMetricKey, { score: number; hasData: boolean; detail?: string }>>,
      }}
    />
  );
}
