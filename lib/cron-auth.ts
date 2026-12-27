import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { dispatchPushForNotification } from "@/lib/push-notifications";
import { logError } from "@/lib/api/errors";
import { scheduledJobs } from "@/lib/launch-env";
import { getPlatformAdminEmails } from "@/lib/platform-admin";

export function isAuthorizedCronRequest(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function collectPages<T>(
  read: (first: number, last: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];
  const size = 200;
  for (let first = 0; ; first += size) {
    const { data, error } = await read(first, first + size - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < size) return rows;
  }
}

function jobDeadline(schedule: string, now: Date): Date {
  const [minute, , , , weekday] = schedule.split(" ");
  const minutes = minute.startsWith("*/")
    ? Number(minute.slice(2)) + 15
    : weekday === "*" ? 25 * 60 : 8 * 24 * 60;
  return new Date(now.getTime() - minutes * 60_000);
}

export async function refreshJobAlerts(service: SupabaseClient, now = new Date()) {
  return Promise.all(scheduledJobs.map(async ({ path, schedule }) => {
    const job = path.split("/").at(-1)!;
    const { data, error } = await service.rpc("record_scheduled_job_alert", {
      p_job: job,
      p_deadline: jobDeadline(schedule, now).toISOString(),
    });
    if (error) throw error;
    return { job, late: data === true };
  }));
}

/** Tells the platform's staff about new alerts, once each: in the app, and by push where they have it on. */
async function announceJobAlerts(service: SupabaseClient) {
  const emails = getPlatformAdminEmails();
  if (!emails.length) throw new Error("No platform staff are set, so nobody can be told about job alerts");
  const { data, error } = await service.rpc("announce_scheduled_job_alerts", { p_staff_emails: emails });
  if (error) throw error;
  for (const alert of (data ?? []) as Array<{ title: string; user_ids: string[] }>) {
    for (const userId of alert.user_ids) {
      await dispatchPushForNotification(service, { userId, title: alert.title, link: "/platform-admin", type: "scheduled_job" });
    }
  }
}

/** The numbers in a job's answer, such as how many people it reminded. */
function countsIn(result: object): Record<string, number> {
  return Object.fromEntries(Object.entries(result).filter((entry): entry is [string, number] => typeof entry[1] === "number"));
}

/** Why a run failed, in a line for the staff page. Emails and long numbers are left out, since they can be a person's. */
export function failureText(err: unknown): string {
  const { code, message } = (err && typeof err === "object" ? err : { message: String(err) }) as { code?: unknown; message?: unknown };
  return [code, message || "No reason given"].filter(Boolean).join(": ")
    .replace(/\S+@\S+/g, "[email]").replace(/\+?\d[\d ().-]{7,}\d/g, "[number]").slice(0, 300);
}

export function cronJob(
  job: string,
  run: (service: SupabaseClient) => Promise<object>,
) {
  return async function GET(request: Request) {
    if (!isAuthorizedCronRequest(request)) {
      return NextResponse.json({ error: "This job could not be authorized." }, { status: 401 });
    }
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      console.error("[scheduled-job]", job, "storage unavailable");
      return NextResponse.json({ error: "This job could not start." }, { status: 503 });
    }

    const service = createClient(url, key);
    let id: string | undefined;
    try {
      const started = await service.from("scheduled_job_runs").insert({ job }).select("id").single();
      if (started.error) throw started.error;
      id = started.data.id;
      const result = await run(service);
      const { error } = await service.from("scheduled_job_runs")
        .update({ outcome: "completed", finished_at: new Date().toISOString(), counts: countsIn(result) }).eq("id", id);
      if (error) throw error;
      return NextResponse.json(result);
    } catch (err) {
      logError(`scheduled-job ${job}`, err);
      if (id) {
        await service.from("scheduled_job_runs")
          .update({ outcome: "failed", finished_at: new Date().toISOString(), error: failureText(err) }).eq("id", id);
      }
      return NextResponse.json({ error: "This job could not finish." }, { status: 500 });
    } finally {
      try {
        await refreshJobAlerts(service);
        await announceJobAlerts(service);
      } catch (err) {
        logError(`scheduled-job ${job} alerts`, err);
      }
    }
  };
}

export async function notifyOnce(
  service: SupabaseClient,
  job: string,
  occurrence: string,
  notice: { userId: string; orgId: string; type: string; title: string; body?: string; link: string; sendPush?: boolean },
) {
  const { data, error } = await service.rpc("create_scheduled_job_notification", {
    p_job: job,
    p_occurrence: occurrence,
    p_org_id: notice.orgId,
    p_user_id: notice.userId,
    p_type: notice.type,
    p_title: notice.title,
    p_body: notice.body ?? null,
    p_link: notice.link,
  });
  if (error) throw error;
  if (data && notice.sendPush !== false) {
    const { userId, title, link, type } = notice;
    await dispatchPushForNotification(service, { userId, title, link, type });
  }
  return data === true;
}
