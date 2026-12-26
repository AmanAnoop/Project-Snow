// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import axe from "axe-core";

type Row = Record<string, unknown>;
const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";
let tables: Record<string, Row[]>;
let signedIn: string | null;

function fakeSupabase() {
  return {
    auth: { getUser: async () => ({ data: { user: signedIn ? { id: signedIn } : null } }) },
    rpc: async () => ({ data: true, error: null }),
    from(table: string) {
      const tests: Array<(r: Row) => boolean> = [];
      const rows = () => (tables[table] ?? []).filter((r) => tests.every((t) => t(r)));
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => { tests.push((r) => r[c] === v); return q; },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      };
      return q;
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeSupabase(), createServiceClient: async () => fakeSupabase() }));
vi.mock("@/lib/positions-db", () => ({
  loadPositions: async () => [
    { id: "p1", key: "treasurer", title: "Treasurer", description: null, sort_order: 1, role_backed: true, sensitive: true,
      holders: [{ id: "h1", user_id: "u-real", member_id: "m-real", name: "Real Person", starts_on: null, ends_on: null }],
      permissions: ["view_payments", "manage_payments", "manage_budget"] },
    { id: "p2", key: "social_chair", title: "Social chair", description: null, sort_order: 2, role_backed: true, sensitive: false,
      holders: [], permissions: ["manage_events", "manage_guest_lists", "send_announcements"] },
  ],
}));

import { GET } from "@/app/api/members/seat-preview/route";
import { changeAreas, EXAMPLE_PEOPLE, sampleHome, SeatPreview } from "@/components/members/seat-preview";

const ctx = { params: Promise.resolve({}) } as never;
const call = () => GET(new Request(`https://t.test/api/members/seat-preview?org_id=${ORG}`), ctx);
const member = (userId: string, role: string, status = "active", org = ORG) =>
  ({ org_id: org, user_id: userId, role, status, organizations: { settings: {} } });

beforeEach(() => {
  signedIn = "u-owner";
  tables = {
    platform_settings: [{ key: "feature_flags", value: { seat_preview: true } }],
    organizations: [{ id: ORG, type: "fraternity", settings: { platform_modules: { seat_preview: true } } }],
    org_members: [
      member("u-owner", "owner"), member("u-pres", "president"), member("u-treas", "treasurer"),
      member("u-alex", "general_member"), member("u-sus", "president", "suspended"), member("u-other", "owner", "active", OTHER),
    ],
  };
});
afterEach(cleanup);

describe("preview as a seat: who can use it (#290)", () => {
  it("is off until the seat_preview switch is on for the platform and the chapter", async () => {
    tables.organizations[0].settings = {};
    expect((await call()).status).toBe(404);
    tables.organizations[0].settings = { platform_modules: { seat_preview: true } };
    tables.platform_settings = [{ key: "feature_flags", value: { seat_preview: false } }];
    expect((await call()).status).toBe(404);
  });

  it("gives the owner each seat's name and permissions, and never who holds it", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.menu).toContain("Dashboard");
    expect(body.seats).toEqual([
      { id: "p1", title: "Treasurer", permissions: ["view_payments", "manage_payments", "manage_budget"] },
      { id: "p2", title: "Social chair", permissions: ["manage_events", "manage_guest_lists", "send_announcements"] },
    ]);
    expect(JSON.stringify(body)).not.toMatch(/Real Person|u-real|m-real/);
  });

  it("lets the president use it too", async () => {
    signedIn = "u-pres";
    expect((await call()).status).toBe(200);
  });

  it("refuses other officers, plain members, suspended members, other chapters and signed-out people", async () => {
    for (const [who, status] of [["u-treas", 403], ["u-alex", 403], ["u-sus", 403], ["u-other", 403], [null, 401]] as const) {
      signedIn = who;
      expect((await call()).status, String(who)).toBe(status);
    }
  });
});

describe("preview as a seat: what it shows (#290)", () => {
  it("names where a seat can make changes, from its permissions", () => {
    expect(changeAreas([])).toEqual([]);
    expect(changeAreas(["manage_payments", "manage_budget"])).toEqual(["Dues", "Budget & Finance"]);
  });

  it("shows the real menu, the one every member sees, from the same builder as the sidebar", async () => {
    const { buildSidebarNavigation } = await import("@/lib/sidebar-navigation");
    const { mergeFeatureFlags, resolveOrgFeatureFlags } = await import("@/lib/platform-feature-flags");
    const flags = resolveOrgFeatureFlags(mergeFeatureFlags({ seat_preview: true }), [tables.organizations[0].settings]);
    const real = buildSidebarNavigation("greek", { featureFlags: flags }).flatMap((s) => s.items.map((i) => i.label));
    expect(real).not.toContain("Interchapter");
    const body = await (await call()).json();
    expect(body.menu).toEqual([...new Set(real)]);
  });

  it("fills the sample Home with made-up people only", () => {
    const people = sampleHome(["manage_payments", "manage_housing", "edit_roster"]).flatMap((c) => c.people ?? []);
    expect(people.length).toBeGreaterThan(0);
    for (const name of people) expect(EXAMPLE_PEOPLE).toContain(name);
  });

  it("says plainly that it's a preview with example data and nothing can change", async () => {
    render(<SeatPreview seat={{ id: "p1", title: "Treasurer", permissions: ["view_payments", "manage_payments"] }} menu={["Home", "Members"]} />);
    const region = screen.getByRole("region", { name: "Preview as Treasurer" });
    expect(within(region).getByRole("note").textContent).toMatch(/examples, not your chapter's, and nothing here can be changed/);
    expect(within(region).getByText("4 members owe $820 in total.")).toBeTruthy();
    expect(within(region).getByText("Manage chapter payments")).toBeTruthy();
    expect(within(region).queryAllByRole("button")).toHaveLength(0);
    expect((await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);
  });
});
