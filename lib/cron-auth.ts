import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { dispatchPushForNotification } from "@/lib/push-notifications";
import { scheduledJobs } from "@/lib/launch-env";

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
        .update({ outcome: "completed", finished_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
      return NextResponse.json(result);
    } catch {
      if (id) {
        await service.from("scheduled_job_runs")
          .update({ outcome: "failed", finished_at: new Date().toISOString() }).eq("id", id);
      }
      console.error("[scheduled-job]", job, "run failed");
      return NextResponse.json({ error: "This job could not finish." }, { status: 500 });
    } finally {
      try {
        await refreshJobAlerts(service);
      } catch {
        console.error("[scheduled-job]", job, "status unavailable");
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
