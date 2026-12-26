// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
const params = { type: "roster" };
const org = { orgId: "o1", orgName: "Test chapter", orgType: "fraternity" };
const access = { can: (_p: string) => true, loading: false };
const upsert = vi.fn(async () => ({ error: null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }), useParams: () => params }));
vi.mock("@/hooks/use-org", () => ({ useOrg: () => org }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => access }));
vi.mock("@/lib/photo-access", () => ({ attachPhotoDisplayUrls: async (_s: unknown, rows: unknown[]) => rows }));
vi.mock("@/lib/metrics/finance", () => ({ loadFinanceSnapshot: async () => ({ summary: { charged: 100, collected: 80, collectionRate: 80, outstanding: 20 } }) }));
vi.mock("@/lib/supabase/server", () => ({ createServiceClient: async () => ({ from: () => ({ upsert }) }) }));

import EngagementPage from "@/app/(app)/engagement/page";
import ReportsPage from "@/app/(app)/reports/page";
import ReportDetailPage from "@/app/(app)/reports/[type]/page";
import { FeedPageClient } from "@/components/feed/feed-page-client";
import { HealthPageClient } from "@/components/health/health-page-client";
import { loadFeedTimeline } from "@/lib/feed-timeline";
import { loadHealthScoreForOrg } from "@/lib/health-data";

type Db = Parameters<typeof loadFeedTimeline>[0];
/** Every table answers with its rows, or fails when it is named in `broken`. */
function db(rows: Record<string, unknown[]>, broken: string[] = []): Db {
  const from = (table: string) => {
    const answer = broken.includes(table) ? { data: null, error: { message: "timeout" } } : { data: rows[table] ?? [], error: null };
    const chain: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok) };
    for (const m of ["select", "eq", "gte", "order", "limit", "not", "is", "in"]) chain[m] = () => chain;
    chain.single = async () => ({ data: answer.data?.[0] ?? null, error: answer.error });
    return chain;
  };
  return { from, rpc: async () => ({ data: true, error: null }) } as unknown as Db;
}
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); refresh.mockReset(); upsert.mockClear(); access.can = () => true; access.loading = false; params.type = "roster"; org.orgId = "o1"; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Feed", () => {
  const feed = (failed: boolean, timeline: Parameters<typeof FeedPageClient>[0]["timeline"] = []) =>
    render(<FeedPageClient orgId="o1" orgName="Test chapter" isOfficer={false} timeline={timeline} failed={failed} upcomingEvents={[]} />);
  it.each([[[], false], [["announcements"], true], [["events"], true], [["photos"], true]])("with %j broken, failed is %s", async (broken, failed) => {
    expect((await loadFeedTimeline(db({}, broken), "o1")).failed).toBe(failed);
  });
  it("is empty only when it loaded", () => {
    feed(false); expect(screen.getByText("Feed is empty")).toBeTruthy(); cleanup();
    feed(true); expect(screen.queryByText("Feed is empty")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refresh).toHaveBeenCalledOnce();
  });
  it("shows what it has and says some is missing", () => {
    feed(true, [{ id: "1", type: "announcement", created_at: "2026-10-01T00:00:00Z", data: { title: "Dues are open", body: "Pay by Friday", created_at: "2026-10-01T00:00:00Z" } }]);
    expect(screen.getByText("Dues are open")).toBeTruthy();
    expect(screen.getByText("Some of the feed didn't load")).toBeTruthy();
  });
});

describe("Health", () => {
  const rows = { organizations: [{ type: "fraternity" }], member_profiles: [{ membership_status: "active", forms_completed: 1, forms_required: 1 }], tasks: [{ status: "done" }], events: [{ id: "e1" }], event_rsvps: [{ checked_in: true, event_id: "e1" }] };
  it("keeps the score when everything was read", async () => {
    expect(await loadHealthScoreForOrg(db(rows), "o1", "u1")).toMatchObject({ partial: false });
    expect(upsert).toHaveBeenCalledOnce();
  });
  it.each(["member_profiles", "payments", "pnm_leads", "events", "event_rsvps", "tasks", "reimbursements", "budgets"])("never keeps a score when %s could not be read", async (table) => {
    expect(await loadHealthScoreForOrg(db(rows, [table]), "o1", "u1")).toMatchObject({ partial: true });
    expect(upsert).not.toHaveBeenCalled();
  });
  const page = (partial: boolean) => render(<HealthPageClient orgId="o1" initial={{ composite: null, metricsUsed: 0, metricsTotal: 8, partial, meta: {} }} />);
  it("says the score may be off instead of not enough data", () => {
    page(false); expect(screen.getByText("Not enough data yet")).toBeTruthy(); cleanup();
    page(true); expect(screen.queryByText("Not enough data yet")).toBeNull();
    expect(screen.getByText("This score may be off")).toBeTruthy();
  });
  it.each([["refused", async () => reply({ error: 'relation "x"' }, 500)], ["offline", async () => { throw new TypeError("offline"); }]])("a refresh that is %s shows a plain sentence", async (_n, fetcher) => {
    vi.stubGlobal("fetch", vi.fn(fetcher));
    page(false);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Refresh" })); });
    expect(screen.getByRole("alert").textContent).toContain("The score didn't update");
    expect(document.body.textContent).not.toContain("relation");
  });
});

describe("Engagement", () => {
  const answers = (bad?: string) => vi.fn(async (url: string) => {
    const part = url.includes("rsvps") ? (url.includes("checked_in") ? "checkins" : "counts") : url.startsWith("/api/members") ? "members" : "events";
    if (part === bad) return reply({ error: "timeout" }, 500);
    if (part === "members") return reply([{ id: "m1", full_name: "Sam Lee", membership_status: "active" }]);
    if (part === "events") return reply([{ id: "e1", title: "Bonfire", type: "brotherhood", starts_at: new Date(Date.now() - 86_400_000).toISOString() }]);
    return reply(part === "checkins" ? { rsvps: [{ member_id: "m1", event_id: "e1", checked_in: true }] } : { counts: { e1: { going: 1 } } });
  });
  it.each(["members", "events", "checkins", "counts"])("shows an error, not zeros, when %s fails, and can try again", async (bad) => {
    vi.stubGlobal("fetch", answers(bad));
    await act(async () => { render(<EngagementPage />); });
    expect(screen.getByRole("alert").textContent).toContain("Engagement didn't load");
    expect(screen.queryByText("Sam Lee")).toBeNull();
    vi.stubGlobal("fetch", answers());
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
    expect(screen.getByText("Sam Lee")).toBeTruthy();
    expect(screen.getByText("1/1")).toBeTruthy();
  });
  it("tells an empty filter from having no events", async () => {
    vi.stubGlobal("fetch", answers());
    await act(async () => { render(<EngagementPage />); });
    fireEvent.click(screen.getByRole("button", { name: "Upcoming" }));
    expect(screen.getByText("No events match this filter")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.getByText("Bonfire")).toBeTruthy();
  });
});

describe("Reports", () => {
  it("waits for access before saying anything about it", () => {
    access.loading = true; access.can = () => false;
    render(<ReportsPage />);
    expect(screen.getByRole("status").textContent).toBe("Loading");
    expect(screen.queryByText("Limited access")).toBeNull();
    expect(screen.queryByRole("button", { name: "Export CSV" })).toBeNull();
  });
  it.each(["plain member", "suspended member", "officer from another chapter"])("shows a %s the access message without loading report data", () => {
    access.can = () => false;
    render(<ReportsPage />);
    expect(screen.getByText("Limited access")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Export CSV" })).toBeNull(); cleanup();
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    render(<ReportDetailPage />);
    expect(screen.getByText("You don't have access to reports")).toBeTruthy();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("shows the controls to someone with access", () => {
    render(<ReportsPage />);
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeTruthy();
  });
  it("tells a failed report from an empty one", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({}, 500)));
    await act(async () => { render(<ReportDetailPage />); });
    expect(screen.getByRole("alert").textContent).toContain("The report didn't load");
    vi.stubGlobal("fetch", vi.fn(async () => reply({ rows: [] })));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
    expect(screen.getByText("Nothing in this report yet")).toBeTruthy();
  });
  it("hides completed report rows while access to the next chapter is checked", async () => {
    const fetcher = vi.fn(async () => reply({ rows: [{ Name: "First Chapter Member" }] }));
    vi.stubGlobal("fetch", fetcher);
    const { rerender } = render(<ReportDetailPage />);
    await screen.findByText("First Chapter Member");

    org.orgId = "o2";
    access.loading = true;
    access.can = () => false;
    rerender(<ReportDetailPage />);
    expect(screen.queryByText("First Chapter Member")).toBeNull();
    expect(screen.queryByRole("button", { name: "Export CSV" })).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("offers a way back from a report that does not exist", () => {
    params.type = "constructor";
    render(<ReportDetailPage />);
    expect(screen.getByRole("link", { name: "See all reports" }).getAttribute("href")).toBe("/reports");
  });
});
