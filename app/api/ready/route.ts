import { NextResponse } from "next/server";
import { getLaunchReadiness, getMigrationInventory, scheduledJobs } from "@/lib/launch-env";

/** Public ops endpoint — no secrets, no DB. Use for deploy smoke checks. */
export async function GET() {
  const readiness = getLaunchReadiness();
  const status = readiness.readyForPilot ? 200 : 503;

  return NextResponse.json(
    {
      service: "touseos",
      status: readiness.readyForPilot ? "ok" : "degraded",
      env: readiness,
      migrations: getMigrationInventory(),
      webhooks: {
        stripe: "/api/stripe/webhook",
        twilio: "/api/twilio/webhook",
        plaid: "/api/webhooks/plaid",
      },
      cron: {
        paths: scheduledJobs.map(({ path }) => path),
        schedule: scheduledJobs,
        auth: "Authorization: Bearer <CRON_SECRET>",
      },
    },
    { status },
  );
}
