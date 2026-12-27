import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => {
  const scheduled = vi.fn();
  const push = vi.fn();
  const signedInClient = vi.fn();
  const inserted: Array<Record<string, unknown>> = [];
  const mockRpc = vi.fn(async (name: string) => ({
    data: name === "mark_overdue_charges" ? { marked: 0, recipients: [] } : name === "claim_removed_files" ? [] : 0,
    error: null,
  }));
  const from = vi.fn(() => {
    const result = { data: [], error: null };
    const chain = {
      select: () => chain,
      insert: (row: Record<string, unknown>) => { inserted.push(row); return chain; },
      update: () => chain,
      eq: () => chain,
      is: () => chain,
      gte: () => chain,
      lt: () => chain,
      lte: () => chain,
      in: () => chain,
      not: () => chain,
      neq: () => chain,
      order: () => chain,
      range: async () => result,
      single: async () => ({ data: { id: "run" }, error: null }),
      then: (done: (value: typeof result) => void) => Promise.resolve(result).then(done),
    };
    return chain;
  });
  return { inserted, mockRpc, from, auth: vi.fn(), push, scheduled, signedInClient };
});

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ from: mock.from, rpc: (name: string) => {
    const pending = mock.mockRpc(name);
    return Object.assign(pending, { single: () => pending });
  } }),
}));
vi.mock("@/lib/scheduled-comms", () => ({
  processDueScheduledMessages: mock.scheduled,
}));
vi.mock("@/lib/housing-rent", () => ({ createHousingRentCharges: vi.fn() }));
vi.mock("@/lib/stripe-connect", () => ({ isStripeConnectEnabled: () => false }));
vi.mock("@/lib/stripe-connect-sync", () => ({ syncOrgStripeConnectSettings: vi.fn() }));
vi.mock("@/lib/push-notifications", () => ({ dispatchPushForNotification: mock.push }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: mock.signedInClient,
  createServiceClient: async () => ({ from: mock.from }),
}));
import { GET as eventReminders } from "@/app/api/cron/event-reminders/route";
import { GET as expireSignatures } from "@/app/api/cron/expire-signatures/route";
import { GET as forms } from "@/app/api/cron/forms-due/route";
import { GET as overdueDues } from "@/app/api/cron/overdue-dues/route";
import { GET as scheduledMessages } from "@/app/api/cron/process-scheduled/route";
import { GET as dues } from "@/app/api/cron/recurring-dues/route";
import { GET as rent } from "@/app/api/cron/recurring-housing-rent/route";
import { GET as recurringTasks } from "@/app/api/cron/recurring-tasks/route";
import { GET as social } from "@/app/api/cron/social-calendar-reminders/route";
import { GET as rideCleanup } from "@/app/api/cron/ride-cleanup/route";
import { GET as stripeSync } from "@/app/api/cron/sync-stripe-connect/route";
import { GET as nudges } from "@/app/api/cron/task-nudges/route";
import { GET as cleanUpFiles } from "@/app/api/cron/clean-up-files/route";
import { GET as dueSoon } from "@/app/api/cron/tasks-due-soon/route";
import { GET as report } from "@/app/api/reports/[type]/route";
import { GET as supportStatus } from "@/app/api/platform-admin/operations/route";
import { getMigrationInventory, scheduledJobs } from "@/lib/launch-env";
import { collectPages, notifyOnce } from "@/lib/cron-auth";
import { isPlatformImpersonationEnabled } from "@/lib/platform-impersonate";
import { serializeReportCsv } from "@/lib/report-builders";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost:54321");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-placeholder");
  vi.stubEnv("CRON_SECRET", "test-cron-placeholder");
  mock.inserted.length = 0;
  mock.from.mockClear();
  mock.scheduled.mockResolvedValue({ processed: 0, skipped: 0, errors: [] });
  mock.signedInClient.mockResolvedValue({ auth: { getUser: mock.auth }, rpc: async () => ({ data: false, error: null }) });
  mock.auth.mockResolvedValue({ data: { user: null } });
});

afterEach(() => vi.unstubAllEnvs());

const jobs = [
  ["event-reminders", eventReminders], ["expire-signatures", expireSignatures], ["forms-due", forms], ["overdue-dues", overdueDues],
  ["process-scheduled", scheduledMessages], ["recurring-dues", dues], ["recurring-housing-rent", rent],
  ["recurring-tasks", recurringTasks], ["social-calendar-reminders", social], ["sync-stripe-connect", stripeSync],
  ["ride-cleanup", rideCleanup], ["task-nudges", nudges], ["tasks-due-soon", dueSoon], ["clean-up-files", cleanUpFiles],
] as const;

describe("scheduled job routes", () => {
  it.each(jobs)("%s is closed without the secret and can run twice against empty fixtures", async (job, handler) => {
    const request = new Request(`http://localhost/api/cron/${job}`, {
      headers: { Authorization: "Bearer test-cron-placeholder" },
    });
    vi.stubEnv("CRON_SECRET", "");
    expect((await handler(request)).status).toBe(401);
    expect(mock.from).not.toHaveBeenCalled();
    vi.stubEnv("CRON_SECRET", "test-cron-placeholder");
    expect((await handler(request)).status).toBe(200);
    expect((await handler(request)).status).toBe(200);
    expect(mock.inserted.filter((row) => row.job === job)).toHaveLength(2);
  });

  it("uses the actual deploy schedule and SQL filenames", () => {
    expect(scheduledJobs.map(({ path }) => path.replace("/api/cron/", "")).sort())
      .toEqual(jobs.map(([name]) => name).sort());
    const migrations = getMigrationInventory();
    expect(migrations.files).toContain("227_scheduled_dues.sql");
    expect(migrations.files.at(-1)).toBe(migrations.latest);
  });
});

describe("reports", () => {
  it("reads past 1,000 source rows in bounded pages", async () => {
    const all = Array.from({ length: 1_117 }, (_, i) => i);
    const got = await collectPages(async (start, end) => ({ data: all.slice(start, end + 1), error: null }));
    expect(got).toEqual(all);
  });
  it("protects spreadsheet cells and preserves numbers and embedded quotes", () => {
    expect(serializeReportCsv([{
      member: "  =2+2",
      email: "\tname",
      phone: "+123",
      note: 'Hi, "there"\r\nagain',
      amount: -15,
    }])).toBe([
      '"member","email","phone","note","amount"',
      '"\'  =2+2","\'\tname","\'+123","Hi, ""there""\r\nagain","-15"',
    ].join("\r\n"));
  });
  it("denies a direct export when the chapter role cannot use reports", async () => {
    mock.auth.mockResolvedValue({ data: { user: { id: "member" } } });
    const response = await report(new Request("http://localhost/api/reports/roster?orgId=chapter"),
      { params: Promise.resolve({ type: "roster" }) });
    expect(response.status).toBe(403);
    expect(mock.from).not.toHaveBeenCalled();
  });
});

it("allows only signed-in platform staff to read job errors", async () => {
  expect((await supportStatus()).status).toBe(401);
  mock.auth.mockResolvedValue({ data: { user: { id: "officer", email: "officer@example.test" } } });
  expect((await supportStatus()).status).toBe(403);
  expect(mock.from).not.toHaveBeenCalled();
});

it("keeps view-as-chapter off unless it is explicitly enabled", () => {
  vi.stubEnv("PLATFORM_IMPERSONATION_ENABLED", "");
  expect(isPlatformImpersonationEnabled()).toBe(false);
  vi.stubEnv("PLATFORM_IMPERSONATION_ENABLED", "true");
  expect(isPlatformImpersonationEnabled()).toBe(true);
});


it("leaves messages waiting for setup without marking the scheduled job as failed", async () => {
  const request = new Request("http://localhost/api/cron/process-scheduled", {
    headers: { Authorization: "Bearer test-cron-placeholder" },
  });
  mock.scheduled.mockResolvedValue({
    processed: 0,
    skipped: 2,
    errors: [
      "Message id: Texting is not set up yet, so the text is waiting. Ask the TouseOS team to turn it on.",
      "Message id: Email is not set up yet, so the email is waiting. Ask the TouseOS team to turn it on.",
    ],
  });
  expect((await scheduledMessages(request)).status).toBe(200);
  mock.scheduled.mockResolvedValue({ processed: 0, skipped: 1, errors: ["Message id: could not claim"] });
  expect((await scheduledMessages(request)).status).toBe(500);
});

it("leaves reminder text in the app when sending a push", async () => {
  const service = { rpc: vi.fn(async () => ({ data: true, error: null })) };
  await notifyOnce(service as never, "forms-due", "today", {
    userId: "member", orgId: "chapter", type: "form_missing", title: "Form completion reminder",
    body: "Please complete your private form.", link: "/forms",
  });
  expect(service.rpc).toHaveBeenCalledWith("create_scheduled_job_notification",
    expect.objectContaining({ p_body: "Please complete your private form." }));
  expect(mock.push).toHaveBeenCalledWith(service, {
    userId: "member", type: "form_missing", title: "Form completion reminder", link: "/forms",
  });
});

it("exports a roster over 1,000 rows using scoped member details and visibility rules", async () => {
  mock.auth.mockResolvedValue({ data: { user: { id: "viewer" } } });
  const records = Array.from({ length: 1_117 }, (_, index) => ({
    id: String(index), user_id: index === 0 ? "viewer" : `user-${index}`, full_name: `Person ${index}`, email: "private@example.test",
    profile_visibility: "private", membership_status: "active",
  }));
  const query = {
    select: vi.fn(() => query),
    eq: () => query,
    neq: () => query,
    or: () => query,
    order: () => query,
    range: async (first: number, last: number) => ({ data: records.slice(first, last + 1), error: null }),
  };
  const rpc = vi.fn(async (name: string, args: { p_member_ids?: string[] }) => {
    if (name === "has_permission") return { data: true, error: null };
    if (name === "is_org_officer") return { data: false, error: null };
    expect(args.p_member_ids?.length).toBeLessThanOrEqual(200);
    return { data: [{ member_id: "0", phone: "555-0100" }], error: null };
  });
  mock.signedInClient.mockResolvedValue({ auth: { getUser: mock.auth }, from: () => query, rpc });
  const response = await report(new Request("http://localhost/api/reports/roster?orgId=chapter"),
    { params: Promise.resolve({ type: "roster" }) });
  expect(response.status).toBe(200);
  expect(query.select.mock.calls[0]).toEqual([expect.stringContaining("profile_visibility")]);
  const { rows } = await response.json();
  expect(rows).toHaveLength(1_117);
  expect(rows[0]["Phone"]).toBe("555-0100");
  expect(rows[1]["Phone"]).toBe("");
  expect(rows[1]["Email"]).toBeNull();
});
