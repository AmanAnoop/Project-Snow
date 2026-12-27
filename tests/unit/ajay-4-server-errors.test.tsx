// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ calls: [] as Array<Record<string, unknown>>, notices: [] as object[], fails: false, push: vi.fn(async (_service: unknown, _notice: object) => {}), later: [] as Array<() => unknown> }));
vi.mock("@/lib/push-notifications", () => ({ dispatchPushForNotification: state.push }));
vi.mock("next/server", async (real) => ({ ...(await real<object>()), after: (task: () => unknown) => { state.later.push(task); } }));
// The limits across servers are in the database and tested there.
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc: (_fn: string, args: Record<string, unknown>) => { state.calls.push(args); return { abortSignal: async () => (state.fails ? { data: null, error: { code: "57P03", message: "down" } } : { data: state.notices.splice(0), error: null }) }; } }) }));
import { onRequestError } from "@/instrumentation";
import { dbError } from "@/lib/api/errors";
import { cleanError, cleanPlace, forgetRecentErrors, reportServerError } from "@/lib/observability/server-errors";
import { PlatformOperationsPanel } from "@/components/platform-admin/platform-operations-panel";

let logged: unknown[][];
beforeEach(() => {
  Object.assign(state, { calls: [], notices: [], fails: false, later: [] });
  state.push.mockClear();
  forgetRecentErrors();
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...a) => { logged.push(a); });
  vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("NEXT_RUNTIME", "nodejs"); vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "placeholder"); vi.stubEnv("PLATFORM_ADMIN_EMAILS", "staff@test.local");
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("an error on the live site", () => {
  it("nobody caught reaches staff, in the app and by push, without the address someone opened", async () => {
    state.notices = [{ title: "Something failed on the site", body: "GET /pay/[token].", user_ids: ["staff-1", "staff-2"] }];
    await onRequestError(new TypeError("Cannot read properties of undefined (reading 'amount')"), { path: "/pay/secret-token-123", method: "GET", headers: {} }, { routerKind: "App Router", routePath: "/pay/[token]", routeType: "render", renderSource: "react-server-components", revalidateReason: undefined } as never);
    expect(state.calls).toEqual([{ p_fingerprint: expect.stringMatching(/^[0-9a-f]{32}$/), p_place: "GET /pay/[token]", p_kind: "TypeError", p_detail: "The code used something that wasn't there", p_times: 1, p_staff_emails: ["staff@test.local"] }]);
    expect(state.push.mock.calls.map(([, n]) => n)).toEqual(["staff-1", "staff-2"].map((userId) => ({ userId, title: "Something failed on the site", body: "GET /pay/[token].", link: "/platform-admin", type: "scheduled_job" })));
  });
  it("a route answered plainly is told after the answer, and only when it is ours to fix", async () => {
    expect(dbError({ code: "42501", message: "permission denied for table payments" }, { where: "payments.list" }).status).toBe(403);
    expect(dbError({ code: "P0001", message: "Pick another room." }, { where: "rooms" }).status).toBe(400);
    expect(state.later).toEqual([]);
    expect(dbError({ code: "57014", message: "canceling statement due to statement timeout" }, { where: "payments.list" }).status).toBe(500);
    expect(state.calls).toEqual([]);
    for (const task of state.later) await task();
    expect(state.calls).toMatchObject([{ p_place: "payments.list", p_kind: "57014", p_detail: "The database took too long" }]);
  });
  it("in a loop reaches the database once a minute, with the count", async () => {
    const at = Date.now();
    for (let i = 0; i < 500; i += 1) await reportServerError("GET /api/events", new TypeError("x is not a function"), { now: at + i });
    expect(state.calls).toHaveLength(1);
    await reportServerError("GET /api/events", new TypeError("x is not a function"), { now: at + 60_000 });
    expect(state.calls.map((c) => c.p_times)).toEqual([1, 500]);
  });
  it("of endless kinds stops at 200 a minute", async () => {
    for (let i = 0; i < 1000; i += 1) await reportServerError(`job${String.fromCharCode(97 + (i % 26), 97 + (Math.floor(i / 26) % 26), 97 + Math.floor(i / 676))}`, new TypeError("x"), { now: 1_000_000 });
    expect(state.calls.length).toBeLessThanOrEqual(200);
  });
  it("never breaks anything when the alert itself can't be sent", async () => {
    state.fails = true;
    await expect(reportServerError("GET /api/events", new Error("Ana Reyes"))).resolves.toBeUndefined();
    expect(JSON.stringify(logged)).toBe('[["[server-errors] not reported:","57P03"]]');
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    await expect(reportServerError("GET /api/tasks", null)).resolves.toBeUndefined();
  });
});

it.each([["a preview", "preview", "production"], ["someone's own computer", "", "development"], ["a test", "", "test"]])("%s tells nobody", async (_what, vercel, node) => {
  vi.stubEnv("VERCEL_ENV", vercel); vi.stubEnv("NODE_ENV", node);
  await reportServerError("GET /api/events", new TypeError("x"));
  expect(state.calls).toEqual([]);
});

describe("nothing personal is kept", () => {
  it.each([
    ["GET /api/trips/4f1c2d3e-0000-4000-8000-000000000001/roster?email=ana@test.edu", "GET /api/trips/..."], ["POST /api/pay/Xk3_9aZ", "POST /api/pay/..."], ["GET /join/ana-reyes-family", "GET /join/..."],
    ["GET /api/forms/anareyes", "GET /api/forms/..."], ["GET /Ana/Reyes", "GET /..."], ["events.polls.list", "events.polls.list"], ["scheduled-job forms-due alerts", "scheduled-job forms-due alerts"],
    ["Ana Reyes <ana@test.edu> owes $250", "Somewhere"], ["", "Somewhere"],
  ])("in the place: %s", (from, to) => expect(cleanPlace(from)).toBe(to));
  const PERSON = "Ana Reyes of 12 Elm Street owes 250.00, call 555 010 0010 or ana at test dot edu";
  it.each([
    ["a TypeError", new TypeError(PERSON), "TypeError"], ["a database message", { code: "22000", message: PERSON, details: PERSON, hint: PERSON }, "22000"], ["a database code we know", { code: "57014", message: PERSON }, "57014"],
    ["one of our own sentences", { code: "P0001", message: PERSON }, "P0001"], ["any other error", new Error(PERSON), "Error"], ["an error named after someone", Object.assign(new Error("x"), { name: "AnaReyes" }), "Error"],
    ["a code that is a name", { code: "ANAREYES", message: "x" }, "Error"], ["plain words", PERSON, "Error"], ["nothing", null, "Error"],
  ])("in %s, without quotes around it", async (_what, error, kind) => {
    const clean = cleanError("GET /api/dues", error);
    expect(clean.kind).toBe(kind);
    state.notices = [{ title: "Something failed on the site", body: `${clean.place}.`, user_ids: ["staff-1"] }];
    await reportServerError("GET /api/dues", error);
    const everything = JSON.stringify([clean, state.calls, state.push.mock.calls, logged]);
    expect(state.calls).toHaveLength(1);
    expect(everything).not.toMatch(/\bana\b|anareyes|reyes|elm street|250\.00|555 010|dot edu/i);
  });
  it("and the same fault with another person in it is the same fault", () => {
    const of = (id: string, name: string) => cleanError(`GET /api/trips/${id}`, { code: "22000", message: `bad value ${name}` }).fingerprint;
    expect(of("11111111-1111-4111-8111-111111111111", "Ana")).toBe(of("22222222-2222-4222-8222-222222222222", "Ben"));
  });
});

it.each([
  [[{ fingerprint: "a", place: "GET /api/events", kind: "TypeError", detail: "x is not a function", times: 1200, first_at: "2026-12-27T10:00:00Z", last_at: "2026-12-27T11:00:00Z" }], /TypeError: x is not a function\. 1,200 times/],
  [[], /No errors in the last 30 days/], [null, /This list couldn't be read/],
])("staff see them in Launch setup", async (siteErrors, words) => {
  vi.stubGlobal("fetch", async () => Response.json({ siteErrors, missing: [], jobs: [], errors: [], alerts: [] }));
  render(<PlatformOperationsPanel />);
  expect(await screen.findByText(words)).toBeTruthy();
});
