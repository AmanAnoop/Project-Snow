import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  on: true, allowed: true, rpcs: [] as unknown[],
  leads: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/api-org-role", () => ({
  requireAnyPermission: async () => (state.allowed ? null : new Response("{}", { status: 403 })),
}));
vi.mock("@/lib/platform-feature-flags", () => ({
  getStoredFeatureFlags: async () => ({}),
  resolveOrgFeatureFlags: () => ({ recruitment_closeout: state.on }),
}));
vi.mock("@/lib/supabase/server", () => {
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    rpc: async (name: string, args: unknown) => (state.rpcs.push([name, args]), { data: 2, error: null }),
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      let after = false;
      q.select = q.eq = q.order = q.limit = () => q;
      // The second page of a full read is empty.
      q.gt = () => ((after = true), q);
      q.maybeSingle = async () => ({ data: { settings: {} }, error: null });
      q.then = (done: (v: unknown) => void) => done({ data: table === "pnm_leads" && !after ? state.leads : [], error: null });
      return q;
    },
  };
  return { createClient: async () => client, createServiceClient: async () => client };
});
import { GET, POST } from "@/app/api/pnm/closeout/route";
import { GET as LIST } from "@/app/api/pnm/route";

const get = () => GET(new Request("http://t.test/api?org_id=o1"));
const post = (body: Record<string, unknown>) => POST(new Request("http://t.test/api", { method: "POST", body: JSON.stringify({ orgId: "o1", ...body }) }));
const names = async () => ((await (await LIST(new Request("http://t.test/api?org_id=o1"))).json()) as Array<{ id: string }>).map((l) => l.id);

beforeEach(() => Object.assign(state, {
  on: true, allowed: true, rpcs: [],
  leads: [{ id: "now", archived_at: null }, { id: "old", full_name: "Old", archived_at: "2026-09-30T00:00:00Z" }],
}));

describe("closing out rush", () => {
  it("takes archived recruits off the active list, and shows them in the closeout panel", async () => {
    expect(await names()).toEqual(["now"]);
    const panel = await (await get()).json();
    expect([panel.on, panel.removeContacts, panel.activeIds, panel.archived.map((l: { id: string }) => l.id)]).toEqual([true, false, ["now"], ["old"]]);
  });

  it("archives, restores and saves the retention choice", async () => {
    await post({ action: "closeout", pnmIds: ["now"], removeContacts: false });
    await post({ action: "restore", pnmId: "old" });
    await post({ action: "retention", removeContacts: true });
    expect(state.rpcs).toEqual([
      ["pnm_closeout", { p_org_id: "o1", p_pnm_ids: ["now"], p_remove_contacts: false }],
      ["pnm_restore", { p_org_id: "o1", p_pnm_id: "old" }],
      ["set_recruit_retention", { p_org_id: "o1", p_remove_contacts: true }],
    ]);
  });

  it("does nothing while the switch is off, and hides no one", async () => {
    state.on = false;
    expect((await post({ action: "closeout", pnmIds: ["now"], removeContacts: false })).status).toBe(403);
    expect((await (await get()).json())).toEqual({ on: false });
    expect(await names()).toEqual(["now", "old"]);
    expect(state.rpcs).toEqual([]);
  });

  it("closes nothing unless the list and the contact choice are both confirmed", async () => {
    expect((await post({ action: "closeout" })).status).toBe(400);
    expect((await post({ action: "closeout", pnmIds: ["now"] })).status).toBe(400);
    expect((await post({ action: "closeout", removeContacts: true })).status).toBe(400);
    expect(state.rpcs).toEqual([]);
  });

  it("is only for those who manage recruitment", async () => {
    state.allowed = false;
    expect((await post({ action: "closeout", pnmIds: ["now"], removeContacts: false })).status).toBe(403);
    expect((await get()).status).toBe(403);
    expect(state.rpcs).toEqual([]);
  });
});
