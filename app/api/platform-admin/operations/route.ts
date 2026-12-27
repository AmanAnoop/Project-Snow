import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { requirePlatformAdmin } from "@/lib/platform-admin-auth";
import { refreshJobAlerts } from "@/lib/cron-auth";
import { getLaunchEnvChecks } from "@/lib/launch-env";
import { warmIntegrationSecrets } from "@/lib/integrations";

export async function GET() {
  const auth = await requirePlatformAdmin(await createClient());
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    const service = await createServiceClient();
    await warmIntegrationSecrets();
    const jobs = await refreshJobAlerts(service);
    const [site, errors, alerts, ...latest] = await Promise.all([
      service.from("server_errors").select("fingerprint, place, kind, detail, times, first_at, last_at").neq("fingerprint", "many").order("last_at", { ascending: false }).limit(50),
      service.from("scheduled_job_runs").select("id, job, finished_at, error").eq("outcome", "failed")
        .order("finished_at", { ascending: false }).limit(50),
      service.from("scheduled_job_alerts").select("id, job, opened_at, reason").is("resolved_at", null)
        .order("opened_at", { ascending: false }),
      ...jobs.map(({ job }) => service.from("scheduled_job_runs").select("finished_at, counts")
        .eq("job", job).eq("outcome", "completed").order("finished_at", { ascending: false }).limit(1).maybeSingle()),
    ]);
    // The rest still shows when only this list can't be read.
    if (errors.error || alerts.error || latest.some((row) => row.error)) throw new Error();
    return NextResponse.json({
      missing: getLaunchEnvChecks().filter((item) => !item.ok).map(({ key, label }) => ({ key, label })),
      jobs: jobs.map((job, index) => ({ ...job, lastRun: latest[index].data?.finished_at ?? null, counts: latest[index].data?.counts ?? null })),
      siteErrors: site.error ? null : site.data,
      errors: errors.data,
      alerts: alerts.data,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Scheduled job status could not be loaded." }, { status: 503 });
  }
}
