// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ runs: [] as Record<string, unknown>[], calls: [] as Array<[string, Record<string, unknown>]>, due: [] as object[], push: vi.fn() }));
vi.mock("@/lib/push-notifications", () => ({ dispatchPushForNotification: state.push }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => ({
      insert: (row: Row) => { state.runs.push(row); return { select: () => ({ single: async () => ({ data: { id: "run" }, error: null }) }) }; },
      update: (row: Row) => ({ eq: async () => { Object.assign(state.runs.at(-1)!, row); return { error: null }; } }),
    }),
    // The rules for who is told, and when, are in the database and tested there.
    rpc: async (name: string, args: Row) => {
      state.calls.push([name, args]);
      return { data: name === "announce_scheduled_job_alerts" ? state.due : false, error: null };
    },
  }),
}));
import { cronJob, failureText } from "@/lib/cron-auth";
import { scheduledJobs } from "@/lib/launch-env";
import { PlatformOperationsPanel } from "@/components/platform-admin/platform-operations-panel";

const start = (job: () => Promise<object>) =>
  cronJob("forms-due", job)(new Request("https://t.test/api/cron/forms-due", { headers: { authorization: "Bearer s3cret" } }));
const failed = { job: "forms-due", reason: "failed", title: "A scheduled job failed", user_ids: ["staff-1", "staff-2"] };

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "s3cret");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost:54321");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "placeholder");
  vi.stubEnv("PLATFORM_ADMIN_EMAILS", "staff@test.local");
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.assign(state, { runs: [], calls: [], due: [] });
  state.push.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("a scheduled job", () => {
  it("that fails reaches the platform's staff, and its reason is kept", async () => {
    state.due = [failed];
    const res = await start(async () => { throw { code: "57014", message: "canceling statement due to statement timeout" }; });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "This job could not finish." });
    expect(state.runs).toEqual([expect.objectContaining({ job: "forms-due", outcome: "failed", error: "57014: canceling statement due to statement timeout" })]);
    // The run is saved before anyone is told, and every job's alert is looked at first.
    expect(state.calls.map(([name]) => name)).toEqual([...scheduledJobs.map(() => "record_scheduled_job_alert"), "announce_scheduled_job_alerts"]);
    expect(state.calls.at(-1)![1]).toEqual({ p_staff_emails: ["staff@test.local"] });
    expect(state.push.mock.calls.map(([, notice]) => notice)).toEqual(["staff-1", "staff-2"].map((userId) => ({
      userId, title: "A scheduled job failed", link: "/platform-admin", type: "scheduled_job",
    })));
  });

  it("that finishes keeps its numbers and tells nobody", async () => {
    expect((await start(async () => ({ reminded: 3, orgsScanned: 12, at: "2026-12-27", list: ["x"] }))).status).toBe(200);
    expect(state.runs).toEqual([expect.objectContaining({ outcome: "completed", counts: { reminded: 3, orgsScanned: 12 } })]);
    expect(state.push).not.toHaveBeenCalled();
  });

  it("tells staff about another job that stopped running", async () => {
    state.due = [{ job: "recurring-dues", reason: "late", title: "A scheduled job stopped running", user_ids: ["staff-1"] }];
    expect((await start(async () => ({}))).status).toBe(200);
    expect(state.push).toHaveBeenCalledTimes(1);
  });

  it("still finishes when a push can't be sent", async () => {
    state.due = [failed];
    state.push.mockRejectedValue(new Error("push service down"));
    expect((await start(async () => ({ reminded: 1 }))).status).toBe(200);
  });
});

describe("the reason a run failed", () => {
  it.each([
    [new Error("Some rent charges could not be created"), "Some rent charges could not be created"],
    [{ message: "Could not reach pat@test.local or +1 (555) 010-0199" }, "Could not reach [email] or [number]"],
    ["stopped", "stopped"],
    [undefined, "undefined"],
    [{}, "No reason given"],
  ])("%j", (err, text) => { expect(failureText(err)).toBe(text); });

  it("is kept short", () => { expect(failureText(new Error("x".repeat(5000)))).toHaveLength(300); });
});

it("the staff page shows the reason and what each job did", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    missing: [],
    jobs: [{ job: "overdue-dues", late: false, lastRun: "2026-12-27T12:00:00Z", counts: { markedOverdue: 3, notified: 0 } }, { job: "forms-due", late: true, lastRun: null, counts: null }],
    errors: [{ id: "e1", job: "forms-due", finished_at: "2026-12-27T12:00:00Z", error: "57014: canceling statement" }],
    alerts: [{ id: "a1", job: "forms-due", opened_at: "2026-12-27T12:00:00Z", reason: "failed" }],
  })));
  const page = render(<PlatformOperationsPanel />);
  expect(await screen.findByText(/57014: canceling statement/)).toBeTruthy();
  expect(page.container.textContent).toContain("(marked overdue 3)");
  expect(page.container.textContent).toContain("forms due failed. Opened");
  expect(page.container.textContent).toContain("Needs a look");
});
