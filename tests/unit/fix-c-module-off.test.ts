import { beforeEach, describe, expect, it, vi } from "vitest";

// Two chapters for one person: "on" keeps the modules, "off" has them switched off.
const state = vi.hoisted(() => ({ writes: [] as string[], platform: {} as Record<string, boolean>, broken: "", mine: ["on", "off"], events: ["on", "off"], workspace: null as null | string[] }));

vi.mock("@/lib/supabase/server", () => {
  const settings: Record<string, unknown> = { on: { platform_modules: { vendors: true, interchapter: true } }, off: {} };
  const rows: Record<string, Record<string, unknown>> = {
    vendors: { id: "v1", org_id: "off" },
    org_members: { org_id: "off", user_id: "u1", role: "president", status: "active" },
    interchapter_workspaces: { id: "w1", org_ids: ["off", "partner"] },
  };
  function from(table: string) {
    let id = "";
    let data: unknown = table === "interchapter_workspaces" && state.workspace
      ? { id: "w1", org_ids: state.workspace }
      : rows[table] ?? null;
    // The accepted proposal between the same two chapters.
    if (table === "interchapter_proposals") {
      const [proposing_org_id, target_org_id] = state.workspace ?? ["off", "partner"];
      data = { proposing_org_id, target_org_id, status: "accepted", event_name: "Event" };
    }
    const q: Record<string, unknown> = {};
    q.select = q.order = q.or = q.not = q.neq = q.limit = q.range = () => q;
    q.eq = (col: string, value: string) => { if (col === "id") id = value; return q; };
    q.in = (col: string, values: string[]) => {
      if (table === "organizations") data = values.filter((v) => v in settings).map((v) => ({ settings: settings[v] }));
      if (table === "org_members" && col === "org_id") data = values.filter((v) => state.mine.includes(v)).map((v) => ({ org_id: v }));
      return q;
    };
    for (const write of ["insert", "update", "delete", "upsert"]) q[write] = () => { state.writes.push(`${write} ${table}`); return q; };
    const failed = () => (state.broken === table ? { data: null, error: { message: "read failed" } } : null);
    q.single = q.maybeSingle = async () => failed() ?? {
      data: table === "platform_settings" ? { value: state.platform } : table === "organizations" ? { settings: settings[id] } : data,
      error: null,
    };
    // A person's own chapters, unless the query narrowed them.
    q.then = (done: (v: unknown) => void) => done(failed() ?? {
      data: table === "org_members" && !Array.isArray(data) ? state.mine.map((org_id) => ({ org_id })) : data ?? [],
      error: null,
    });
    return q;
  }
  // Event permission, chapter by chapter.
  const rpc = async (_name: string, { p_org_id }: { p_org_id: string }) => state.broken === "has_permission"
    ? { data: null, error: { message: "read failed" } }
    : { data: state.events.includes(p_org_id), error: null };
  const client = { from, rpc, auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } };
  return { createClient: async () => client, createServiceClient: async () => client };
});

import * as vendors from "@/app/api/vendors/route";
import * as availability from "@/app/api/interchapter/availability/route";
import * as directory from "@/app/api/interchapter/directory/route";
import * as ideas from "@/app/api/interchapter/ideas/route";
import * as messages from "@/app/api/interchapter/messages/route";
import * as orgs from "@/app/api/interchapter/orgs/route";
import * as proposals from "@/app/api/interchapter/proposals/route";
import * as summary from "@/app/api/interchapter/summary/route";
import * as workspaces from "@/app/api/interchapter/workspaces/route";

const get = (query: string) => new Request(`http://t.test/api?${query}`);
const send = (body: object, method = "POST") => new Request("http://t.test/api", { method, body: JSON.stringify(body) });

const CALLS: Array<[string, () => Promise<Response>]> = [
  ["list vendors", () => vendors.GET(get("org_id=off"))],
  ["add a vendor", () => vendors.POST(send({ orgId: "off", name: "DJ" }))],
  ["change a vendor", () => vendors.PATCH(send({ id: "v1", notes: "x" }, "PATCH"))],
  ["delete a vendor", () => vendors.DELETE(get("id=v1"))],
  ["list open dates", () => availability.GET(get("org_id=off"))],
  ["post open dates", () => availability.POST(send({ orgId: "off", availableDates: [] }))],
  ["browse the directory", () => directory.GET(get("exclude_org_id=off"))],
  ["post an idea", () => ideas.POST(send({ orgId: "off", title: "Mixer" }))],
  ["upvote an idea", () => ideas.PATCH(send({ orgId: "off", id: "i1" }, "PATCH"))],
  ["read messages", () => messages.GET(get("org_id=off&partner_org_id=partner"))],
  ["send a message", () => messages.POST(send({ orgId: "off", partnerOrgId: "partner", body: "hi" }))],
  ["search chapters", () => orgs.GET(get("exclude_org_id=off"))],
  ["list proposals", () => proposals.GET(get("org_id=off"))],
  ["send a proposal", () => proposals.POST(send({ orgId: "off", targetOrgId: "partner", eventName: "Mixer" }))],
  ["answer a proposal", () => proposals.PATCH(send({ orgId: "off", id: "p1", status: "accepted" }, "PATCH"))],
  ["read the summary", () => summary.GET(get("orgId=off"))],
  ["open a workspace", () => workspaces.GET(get("id=w1"))],
  ["find a workspace", () => workspaces.GET(get("proposalId=p1"))],
  ["start a workspace", () => workspaces.POST(send({ proposalId: "p1", orgIds: ["off", "partner"] }))],
  ["write in a workspace", () => workspaces.PATCH(send({ id: "w1", chatMessage: "hi" }, "PATCH"))],
];

beforeEach(() => { state.writes = []; state.platform = {}; state.broken = ""; state.mine = ["on", "off"]; state.events = ["on", "off"]; state.workspace = null; });

describe("a chapter with the module switched off", () => {
  it.each(CALLS)("cannot %s, even when the person's other chapter has it", async (_name, call) => {
    const res = await call();
    expect(res.status).toBe(403);
    expect(state.writes).toEqual([]);
  });
});

describe("a chapter with the module on", () => {
  it("still lists its vendors and proposals", async () => {
    expect((await vendors.GET(get("org_id=on"))).status).toBe(200);
    expect((await proposals.GET(get("org_id=on"))).status).toBe(200);
  });

  it("stops when the platform switches the module off for everyone", async () => {
    state.platform = { vendors: false };
    expect((await vendors.GET(get("org_id=on"))).status).toBe(403);
  });
});

const LISTINGS: Array<[string, (query: string) => Promise<Response>]> = [
  ["directory", (query) => directory.GET(get(query))],
  ["chapter search", (query) => orgs.GET(get(query))],
];

describe.each(LISTINGS)("the %s without a chapter in the request", (_name, list) => {
  it("is refused when none of the caller's chapters has the module", async () => {
    state.mine = ["off"];
    expect((await list("")).status).toBe(403);
    state.mine = [];
    expect((await list("")).status).toBe(403);
  });

  it("opens when one of them does", async () => {
    expect((await list("")).status).toBe(200);
  });

  it("is refused for a chapter that isn't the caller's", async () => {
    state.mine = ["off"];
    expect((await list("exclude_org_id=on")).status).toBe(403);
  });
});

describe("when a check can't be read", () => {
  it.each(["platform_settings", "organizations"])("refuses rather than guess (%s)", async (table) => {
    state.broken = table;
    expect((await vendors.GET(get("org_id=on"))).status).toBe(503);
    expect(state.writes).toEqual([]);
  });

  it.each([
    ["directory", () => directory.GET(get(""))],
    ["chapter search", () => orgs.GET(get("exclude_org_id=on"))],
    ["message reader", () => messages.GET(get("org_id=on&partner_org_id=partner"))],
  ])("refuses the %s when the caller's chapters can't be read", async (_name, call) => {
    state.broken = "org_members";
    expect((await call()).status).toBe(503);
    expect(state.writes).toEqual([]);
  });

  it("refuses a vendor change when the vendor can't be read", async () => {
    state.broken = "vendors";
    expect((await vendors.DELETE(get("id=v1"))).status).toBe(503);
    expect(state.writes).toEqual([]);
  });
});

describe("reading messages", () => {
  it("is for the caller's own chapter only", async () => {
    state.mine = ["off"];
    expect((await messages.GET(get("org_id=on&partner_org_id=partner"))).status).toBe(403);
  });
});

const WORKSPACE: Array<[string, () => Promise<Response>]> = [
  ["opened", () => workspaces.GET(get("id=w1"))],
  ["found by its proposal", () => workspaces.GET(get("proposalId=p1"))],
  ["started again", () => workspaces.POST(send({ proposalId: "p1", orgIds: ["on", "partner"] }))],
  ["written in", () => workspaces.PATCH(send({ id: "w1", chatMessage: "hi" }, "PATCH"))],
];

describe.each(WORKSPACE)("a shared workspace being %s", (_name, call) => {
  beforeEach(() => { state.workspace = ["off", "on"]; });

  it("is refused when the chapter with the event job has it switched off", async () => {
    state.events = ["off"];
    expect((await call()).status).toBe(403);
    expect(state.writes).toEqual([]);
  });

  it("is refused with no event job in either chapter", async () => {
    state.events = [];
    expect((await call()).status).toBe(403);
    expect(state.writes).toEqual([]);
  });

  it("opens when one chapter has both", async () => {
    state.events = ["on"];
    expect((await call()).status).toBe(200);
  });

  it("is refused when the permission can't be read", async () => {
    state.broken = "has_permission";
    expect((await call()).status).toBe(503);
    expect(state.writes).toEqual([]);
  });
});

describe("starting a workspace that exists", () => {
  it("checks the chapters on the workspace, not the ones sent", async () => {
    state.workspace = ["off", "partner"];
    expect((await workspaces.POST(send({ proposalId: "p1", orgIds: ["on", "partner"] }))).status).toBe(403);
  });
});
