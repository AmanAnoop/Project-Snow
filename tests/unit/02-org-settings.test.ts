import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";
import { can, type Permission, type RoleName } from "@/lib/permissions";

let db: FakeDb;
// Changed by Agent 14: the route now asks the database's has_permission()
// for chapter settings, so the signed-in client answers it from the role map.
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    ...fakeClient(db, "user"),
    rpc: async (fn: string, args: { p_org_id: string; p_permission: Permission }) => {
      if (fn !== "has_permission") return { data: null, error: { message: "unknown function" } };
      const me = db.tables.org_members.find((m) => m.org_id === args.p_org_id && m.user_id === "u1"
        && !["removed", "pending_invite", "suspended"].includes(String(m.status)));
      return { data: Boolean(me && can(String(me.role) as RoleName, args.p_permission)), error: null };
    },
  }),
  createServiceClient: async () => fakeClient(db, "service"),
}));

import { GET, PATCH } from "@/app/api/org/settings/route";

const ORG = "11111111-1111-4111-8111-111111111111";

function signInAs(role: string, status = "active") {
  db.tables.org_members = [{ id: "m1", org_id: ORG, user_id: "u1", role, status }];
}
const patch = (body: Record<string, unknown>) =>
  PATCH(new Request("https://t.test/api/org/settings", { method: "PATCH", body: JSON.stringify({ orgId: ORG, ...body }) }));
const savedSettings = () => db.tables.organizations[0].settings as Record<string, unknown>;

beforeEach(() => {
  db = createFakeDb();
  db.tables.organizations = [{
    id: ORG,
    type: "fraternity",
    name: "Alpha",
    invite_code: "OLDCODE1",
    settings: { platform_suspended: false, stripe_connect: { charges_enabled: false }, reimbursement_exec_threshold: 250 },
  }];
  signInAs("president");
});
afterEach(() => vi.restoreAllMocks());

describe("platform-owned settings", () => {
  const sneaky = { platform_suspended: true, stripe_connect: { charges_enabled: true }, late_fee_amount: 25 };

  it.each([
    ["on their own", {}],
    ["next to a chapter name", { name: "Alpha Beta" }],
  ])("are dropped when sent %s", async (_label, identity) => {
    expect((await patch({ ...identity, settingsPatch: sneaky })).status).toBe(200);
    expect(savedSettings()).toMatchObject({
      platform_suspended: false,
      stripe_connect: { charges_enabled: false },
      late_fee_amount: 25,
    });
  });
});

describe("invite codes", () => {
  it("come from a secure source and survive the join link", async () => {
    const weak = vi.spyOn(Math, "random");
    const codes = new Set<string>();
    for (let i = 0; i < 20; i += 1) {
      expect((await patch({ regenerateInviteCode: true })).status).toBe(200);
      codes.add(String(db.tables.organizations[0].invite_code));
    }
    expect(weak).not.toHaveBeenCalled();
    expect(codes.size).toBe(20);
    // lib/invite-links keeps upper-case letters and digits, 16 at most.
    for (const code of codes) expect(code).toMatch(/^[A-Z0-9]{10,16}$/);
  });

  it("cannot be replaced by a vice president", async () => {
    signInAs("vice_president");
    expect((await patch({ regenerateInviteCode: true })).status).toBe(403);
    expect(db.writes).toEqual([]);
  });
});

describe("who can change settings", () => {
  it.each(["owner", "president", "vice_president", "advisor"])("%s can", async (role) => {
    signInAs(role);
    expect((await patch({ settingsPatch: { late_fee_amount: 10 } })).status).toBe(200);
    expect(savedSettings().late_fee_amount).toBe(10);
  });

  it.each(["treasurer", "secretary", "pr_chair", "coach", "general_member"])("%s cannot", async (role) => {
    signInAs(role);
    expect((await patch({ settingsPatch: { late_fee_amount: 10 } })).status).toBe(403);
    expect(db.writes).toEqual([]);
  });

  it.each(["pending_invite", "removed"])("an owner whose membership is %s can neither read nor change them", async (status) => {
    signInAs("owner", status);
    expect((await patch({ settingsPatch: { late_fee_amount: 10 } })).status).toBe(403);
    expect((await GET(new Request(`https://t.test/api/org/settings?org_id=${ORG}`))).status).toBe(403);
    expect(db.writes).toEqual([]);
  });
});

describe("the reimbursement limit", () => {
  it.each(["owner", "president"])("%s can change it", async (role) => {
    signInAs(role);
    expect((await patch({ settingsPatch: { reimbursement_exec_threshold: 900 } })).status).toBe(200);
    expect(savedSettings().reimbursement_exec_threshold).toBe(900);
  });

  it.each(["vice_president", "advisor"])("%s cannot change it, and is told why", async (role) => {
    signInAs(role);
    const res = await patch({ settingsPatch: { reimbursement_exec_threshold: 900 } });
    expect([res.status, (await res.json()).error]).toEqual([403, "Only the owner or president can change the reimbursement limit."]);
    expect(writesTo(db, "organizations")).toEqual([]);
  });

  it("does not stop a vice president who sends the limit back unchanged", async () => {
    signInAs("vice_president");
    expect((await patch({ settingsPatch: { reimbursement_exec_threshold: 250, late_fee_amount: 5 } })).status).toBe(200);
  });
});
