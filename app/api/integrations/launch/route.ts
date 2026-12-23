import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { getIntegrationStatuses, warmIntegrationSecrets } from "@/lib/integrations";
import { isStripeConnectEnabled } from "@/lib/stripe-connect";

const officerJobs = [
  { job: "process-scheduled", label: "Scheduled messages", permission: "send_mass_texts" },
  { job: "forms-due", label: "Required form reminders", permission: "manage_documents" },
  { job: "event-reminders", label: "Event reminders", permission: "manage_events" },
  { job: "social-calendar-reminders", label: "Social calendar reminders", permission: "manage_events" },
  { job: "overdue-dues", label: "Overdue dues reminders", permission: "manage_payments" },
  { job: "recurring-dues", label: "Recurring dues", permission: "manage_payments" },
  { job: "recurring-housing-rent", label: "Recurring rent", permission: "manage_housing" },
  { job: "sync-stripe-connect", label: "Card payment setup", permission: "manage_org_settings" },
  { job: "recurring-tasks", label: "Recurring tasks", permission: "manage_org_settings" },
  { job: "task-nudges", label: "Overdue task reminders", permission: "manage_org_settings" },
  { job: "tasks-due-soon", label: "Upcoming task reminders", permission: "manage_org_settings" },
] as const;

export async function GET(request: Request) {
  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "Choose a chapter." }, { status: 400 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to see chapter setup." }, { status: 401 });
  const { data, error } = await supabase.rpc("effective_permissions", { p_org_id: orgId });
  if (error) return NextResponse.json({ error: "Couldn't check your access. Try again." }, { status: 503 });
  const grants = new Set(data ?? []);
  if (!grants.size) return NextResponse.json({ error: "You do not have access to this chapter." }, { status: 403 });

  await warmIntegrationSecrets();
  const jobs = officerJobs.filter(({ permission }) => grants.has(permission));
  const status = getIntegrationStatuses();
  const cardPayments = isStripeConnectEnabled() && status.find(({ id }) => id === "stripe")?.live === true;
  const affected: string[] = [];
  if (jobs.length) {
    if (!process.env.CRON_SECRET?.trim()) {
      affected.push(...jobs.filter(({ job }) => job !== "sync-stripe-connect" || cardPayments).map(({ label }) => label));
    } else {
      const service = await createServiceClient();
      const { data, error } = await service.from("scheduled_job_alerts").select("job")
        .is("resolved_at", null).in("job", jobs.map(({ job }) => job));
      if (error) return NextResponse.json({ error: "Chapter setup could not be loaded." }, { status: 503 });
      const late = new Set((data ?? []).map(({ job }) => job));
      affected.push(...jobs.filter(({ job }) => late.has(job) && (job !== "sync-stripe-connect" || cardPayments))
        .map(({ label }) => label));
    }
  }
  const steps: string[] = [];
  if (grants.has("send_mass_texts") && !status.find(({ id }) => id === "twilio")?.configured) {
    steps.push("Ask the platform team to finish text message setup.");
  }
  if (grants.has("manage_org_settings") && !status.find(({ id }) => id === "resend")?.configured) {
    steps.push("Ask the platform team to finish email setup.");
  }
  return NextResponse.json({ affected, steps, cardPayments }, { headers: { "Cache-Control": "no-store" } });
}
