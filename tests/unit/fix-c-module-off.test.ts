import { beforeEach, describe, expect, it, vi } from "vitest";

// Two chapters for one person: "on" keeps the modules, "off" has them switched off.
const state = vi.hoisted(() => ({ writes: [] as string[], platform: {} as Record<string, boolean> }));

vi.mock("@/lib/supabase/server", () => {
  const settings: Record<string, unknown> = { on: { platform_modules: { vendors: true, interchapter: true } }, off: {} };
  const rows: Record<string, Record<string, unknown>> = {
    vendors: { id: "v1", org_id: "off" },
    org_members: { org_id: "off", user_id: "u1", role: "president", status: "active" },
    interchapter_workspaces: { id: "w1", org_ids: ["off", "partner"] },
  };
  function from(table: string) {
    let id = "";
    let data: unknown = rows[table] ?? null;
    const q: Record<string, unknown> = {};
    q.select = q.order = q.or = q.not = q.neq = () => q;
    q.eq = (col: string, value: string) => { if (col === "id") id = value; return q; };
    q.in = (col: string, values: string[]) => {
      if (table === "organizations") data = values.filter((v) => v in settings).map((v) => ({ settings: settings[v] }));
      if (table === "org_members") data = values.filter((v) => v in settings).map((v) => ({ org_id: v }));
      return q;
    };
    for (const write of ["insert", "update", "delete", "upsert"]) q[write] = () => { state.writes.push(`${write} ${table}`); return q; };
    q.single = q.maybeSingle = async () => ({
      data: table === "platform_settings" ? { value: state.platform } : table === "organizations" ? { settings: settings[id] } : data,
      error: null,
    });
    q.then = (done: (v: unknown) => void) => done({ data: data ?? [], error: null });
    return q;
  }
  const client = { from, auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } };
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

beforeEach(() => { state.writes = []; state.platform = {}; });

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
