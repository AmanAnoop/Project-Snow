// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { existsSync, readFileSync } from "node:fs";
import type { ComponentType } from "react";
import { ConfirmProvider } from "@/components/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
// The same objects on every draw, as in the app. New ones each time would load forever.
const search = new URLSearchParams();
const params = {};
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/x", useSearchParams: () => search, useParams: () => params }));
const org = { orgId: "o1", userId: "u1", role: "president", orgType: "fraternity", orgName: "Test", orgTimeZone: "America/Chicago", loading: false, refresh: async () => {} };
vi.mock("@/hooks/use-org", () => ({ useOrg: () => org }));
const access = { ...org, can: () => true, permissions: new Set(), loading: false };
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => access, refreshPermissions: () => {} }));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/realtime", () => ({ subscribeToChanges: () => () => {} }));
vi.mock("@/lib/supabase/client", () => {
  const q: Record<string, unknown> = { then: (done: (v: unknown) => void) => done({ data: [], error: null }) };
  for (const m of ["select", "eq", "in", "order", "limit", "is", "neq", "not"]) q[m] = () => q;
  for (const m of ["single", "maybeSingle"]) q[m] = async () => ({ data: null, error: null });
  const client = { auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) }, from: () => q, rpc: async () => ({ data: [], error: null }) };
  return { createClient: () => client };
});

type Reply = (url: string) => Response;
let reply: Reply;
let asked: string[];
beforeEach(() => { asked = []; vi.stubGlobal("fetch", async (url: string) => { asked.push(String(url)); return reply(String(url)); }); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const empty = () => Response.json([]);
const only = (api: string, bad: () => Response): Reply => (url) => (url.startsWith(api) ? bad() : empty());
const broken = () => Response.json({ error: "x" }, { status: 500 });
const offline = () => { throw new TypeError("Failed to fetch"); };

const SCREENS: Array<[string, string, string, RegExp, () => Promise<{ default: ComponentType }>]> = [
  ["tasks", "/api/tasks", "The tasks didn't load", /^No tasks/, () => import("@/app/(app)/tasks/page")],
  ["documents", "/api/documents", "The documents didn't load", /^No documents/, () => import("@/app/(app)/documents/page")],
  ["forms", "/api/forms?", "The forms didn't load", /^No forms yet/, () => import("@/app/(app)/forms/page")],
  ["reimbursements", "/api/reimbursements?", "The requests didn't load", /^No (pending requests|reimbursements)/, () => import("@/app/(app)/reimbursements/page")],
  ["notifications", "/api/notifications?", "Your notifications didn't load", /^No (unread )?notifications/, () => import("@/app/(app)/notifications/page")],
  ["risk", "/api/risk/checklists", "The risk checklists didn't load", /^No risk checklists/, () => import("@/app/(app)/risk/page")],
  ["incidents", "/api/incidents", "The incident reports didn't load", /^No incidents filed/, () => import("@/app/(app)/risk/page")],
  ["standards", "/api/standards/cases", "The cases didn't load", /^No (open )?cases/, () => import("@/app/(app)/standards/page")],
  ["alumni", "/api/alumni?", "The alumni didn't load", /^No alumni found/, () => import("@/app/(app)/alumni/page")],
];

describe.each(SCREENS)("%s", (name, api, title, nothing, page) => {
  it.each([["the server fails", broken], ["there is no connection", offline]])("when %s, says so and never that there is nothing", async (_what, bad) => {
    reply = only(api, bad);
    const { default: Page } = await page();
    render(<ConfirmProvider><Page /></ConfirmProvider>);
    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.queryByText(nothing)).toBeNull();
    // Trying again asks again, and an honest empty list then says there is nothing.
    reply = empty;
    const before = asked.length;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
    await waitFor(() => expect(screen.queryByText(title)).toBeNull());
    expect(asked.slice(before).some((url) => url.startsWith(api))).toBe(true);
    if (name !== "tasks") expect(await screen.findByText(nothing)).toBeTruthy();
  });
});

it("someone who may not read incidents sees an empty list, not an error", async () => {
  reply = only("/api/incidents", () => Response.json({ error: "no" }, { status: 403 }));
  const { default: Page } = await import("@/app/(app)/risk/page");
  render(<ConfirmProvider><Page /></ConfirmProvider>);
  expect(await screen.findByText(/^No incidents filed/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

it("every main part of the app has its own loading and error screen", () => {
  for (const part of ["dashboard", "roster", "payments", "events", "tasks", "documents", "forms", "chats", "reimbursements", "standards", "risk", "budget", "finance", "alumni", "housing", "settings", "pnm", "nme", "notifications", "study-hours", "governance", "sports", "club", "profile", "feed", "engagement", "health", "reports"]) {
    for (const file of ["loading", "error"]) expect([part, file, existsSync(`app/(app)/${part}/${file}.tsx`)]).toEqual([part, file, true]);
  }
});

describe("a refresh that fails while older rows are shown", () => {
  const TASK = { id: "t1", title: "Book the DJ", status: "todo", priority: "low", due_date: null, tags: [], assignees: [] };
  it("keeps them, says they may be old until a refresh works, and offers another try", async () => {
    reply = (url) => (url.startsWith("/api/tasks") ? Response.json([TASK]) : empty());
    const { default: Page } = await import("@/app/(app)/tasks/page");
    render(<ConfirmProvider><Page /></ConfirmProvider>);
    await screen.findAllByText("Book the DJ");
    expect(screen.queryByText(/may be out of date/)).toBeNull();
    // Saving works, and the refresh after it doesn't.
    fireEvent.click(screen.getByRole("button", { name: /New task/ }));
    fireEvent.change(await screen.findByPlaceholderText("What needs to be done?"), { target: { value: "Send invites" } });
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => (init?.method ? Response.json({ id: "t2" }) : url.startsWith("/api/tasks") ? broken() : empty()));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create" })); });
    expect(await screen.findByText(/This list may be out of date/)).toBeTruthy();
    expect(screen.getAllByText("Book the DJ").length).toBeGreaterThan(0);
    vi.stubGlobal("fetch", async (url: string) => (url.startsWith("/api/tasks") ? Response.json([TASK]) : empty()));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
    await waitFor(() => expect(screen.queryByText(/may be out of date/)).toBeNull());
  });
  it("every list that can fail has the notice", () => {
    for (const page of ["tasks", "documents", "forms", "reimbursements", "notifications", "risk", "standards", "alumni", "study-hours"]) {
      expect([page, readFileSync(`app/(app)/${page}/page.tsx`, "utf8").includes("<OutOfDate ")]).toEqual([page, true]);
    }
  });
});
