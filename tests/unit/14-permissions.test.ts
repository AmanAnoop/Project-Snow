/**
 * Agent 14 permission step: chapter settings and roster editing ask the
 * database's has_permission(), so a seat that holds the permission counts.
 * The invite code and the reimbursement limit keep their own narrower checks.
 * The database side is proved in supabase/tests/database/14_permissions.test.sql.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";

const ORG = "11111111-1111-4111-8111-111111111111";
let db: FakeDb;
/** Permissions held through a seat, on top of the role map. */
let seatPermissions: string[] = [];
let rpcFails = false;
const rpcCalls: Array<[string, Record<string, unknown>]> = [];

vi.mock("@/lib/supabase/server", async () => {
  const { can } = await import("@/lib/permissions");
  return {
    createClient: async () => ({
      ...fakeClient(db, "user"),
      rpc: async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push([fn, args]);
        if (rpcFails) return { data: null, error: { message: "down" } };
        if (fn !== "has_permission") return { data: null, error: { message: "unknown function" } };
        const me = db.tables.org_members?.find((m) => m.org_id === args.p_org_id && m.user_id === "u1"
          && !["removed", "pending_invite", "suspended"].includes(String(m.status)));
        const permission = String(args.p_permission);
        const held = Boolean(me && (can(String(me.role) as never, permission as never) || seatPermissions.includes(permission)));
        return { data: held, error: null };
      },
    }),
    createServiceClient: async () => fakeClient(db, "service"),
  };
});

import { PATCH as patchSettings } from "@/app/api/org/settings/route";
import { PATCH as patchMember } from "@/app/api/members/[id]/route";
import { POST as inviteMembers } from "@/app/api/members/invite/route";

function signInAs(role: string, seats: string[] = [], status = "active") {
  db.tables.org_members = [{ id: "m1", org_id: ORG, user_id: "u1", role, status }];
  seatPermissions = seats;
}
const settings = (body: Record<string, unknown>) =>
  patchSettings(new Request("https://t.test/api/org/settings", { method: "PATCH", body: JSON.stringify({ orgId: ORG, ...body }) }));
const member = (body: Record<string, unknown>) =>
  patchMember(new Request("https://t.test/api/members/p1", { method: "PATCH", body: JSON.stringify({ orgId: ORG, ...body }) }),
    { params: Promise.resolve({ id: "p1" }) });
const invite = (body: Record<string, unknown>) =>
  inviteMembers(new Request("https://t.test/api/members/invite", { method: "POST", body: JSON.stringify({ orgId: ORG, ...body }) }));

beforeEach(() => {
  db = createFakeDb();
  db.tables.organizations = [{ id: ORG, type: "fraternity", name: "Alpha", invite_code: "OLDCODE1", settings: { reimbursement_exec_threshold: 250 } }];
  db.tables.member_profiles = [{ id: "p1", org_id: ORG, full_name: "Pat", updated_at: "2026-12-01T00:00:00Z" }];
  rpcFails = false;
  rpcCalls.length = 0;
  signInAs("president");
});

describe("chapter settings", () => {
  it("ask the shared manage_org_settings permission", async () => {
    await settings({ name: "Alpha Beta" });
    expect(rpcCalls).toContainEqual(["has_permission", { p_org_id: ORG, p_permission: "manage_org_settings" }]);
  });

  it.each(["owner", "president", "vice_president", "advisor"])("let a %s save, as before", async (role) => {
    signInAs(role);
    expect((await settings({ name: "Alpha Beta" })).status).toBe(200);
  });

  it.each(["secretary", "treasurer", "general_member"])("refuse a %s without a seat, as before", async (role) => {
    signInAs(role);
    const res = await settings({ name: "Alpha Beta" });
    expect(res.status).toBe(403);
    expect(writesTo(db, "organizations")).toHaveLength(0);
  });

  it("let a member whose seat holds the permission save", async () => {
    signInAs("general_member", ["manage_org_settings"]);
    expect((await settings({ name: "Alpha Beta" })).status).toBe(200);
    expect(db.tables.organizations[0].name).toBe("Alpha Beta");
  });

  it("keep the invite code to the owner, president and advisor, even for a settings seat", async () => {
    signInAs("general_member", ["manage_org_settings"]);
    const res = await settings({ regenerateInviteCode: true });
    expect(res.status).toBe(403);
    expect(db.tables.organizations[0].invite_code).toBe("OLDCODE1");
  });

  it("keep the reimbursement limit to the owner and president, even for a vice president or a settings seat", async () => {
    for (const [role, seats] of [["vice_president", []], ["general_member", ["manage_org_settings"]]] as const) {
      signInAs(role, [...seats]);
      const res = await settings({ settingsPatch: { reimbursement_exec_threshold: 5000 } });
      expect(res.status).toBe(403);
    }
    expect((db.tables.organizations[0].settings as Record<string, unknown>).reimbursement_exec_threshold).toBe(250);
  });

  it("say so when access can't be checked, and change nothing", async () => {
    rpcFails = true;
    const res = await settings({ name: "Alpha Beta" });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/Try again/);
    expect(writesTo(db, "organizations")).toHaveLength(0);
  });
});

describe("roster editing", () => {
  it("asks the shared edit_roster permission for a member edit", async () => {
    signInAs("treasurer");
    const res = await member({ fullName: "Patricia" });
    expect(res.status).toBe(403);
    expect(rpcCalls).toContainEqual(["has_permission", { p_org_id: ORG, p_permission: "edit_roster" }]);
    expect(writesTo(db, "member_profiles")).toHaveLength(0);
  });

  it("lets a member whose seat holds edit_roster reach the edit", async () => {
    signInAs("general_member", ["edit_roster"]);
    const res = await member({ fullName: "Patricia" });
    expect(res.status).not.toBe(403);
  });

  it("refuses invites from someone who can't edit the roster, in plain words", async () => {
    signInAs("social_chair");
    const res = await invite({ email: "new@test.local" });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("Only officers who manage the roster can invite members");
    expect(rpcCalls).toContainEqual(["has_permission", { p_org_id: ORG, p_permission: "edit_roster" }]);
  });

  it("passes on a failed access check for invites instead of calling it a refusal", async () => {
    rpcFails = true;
    const res = await invite({ email: "new@test.local" });
    expect(res.status).toBe(503);
  });
});
