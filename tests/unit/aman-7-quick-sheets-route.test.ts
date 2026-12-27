import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";

let tables: Record<string, Row[]>;
let signedIn: string | null;
let rpcFails: boolean;

const POSTERS = new Set(["owner", "president", "vice_president"]);
const ROSTER_EDITORS = new Set(["owner", "president", "vice_president", "secretary"]);

/** A stand-in client. has_permission follows the caller's role, as the database does for these two. */
function fakeSupabase() {
  return {
    auth: { getUser: async () => ({ data: { user: signedIn ? { id: signedIn } : null } }) },
    rpc: async (name: string, args: { p_org_id: string; p_permission: string }) => {
      if (rpcFails) return { data: null, error: { message: "down" } };
      expect(name).toBe("has_permission");
      const me = tables.org_members.find((m) => m.user_id === signedIn && m.org_id === args.p_org_id && m.status === "active");
      const role = String(me?.role ?? "");
      const allowed = args.p_permission === "edit_roster" ? ROSTER_EDITORS.has(role) : POSTERS.has(role);
      return { data: allowed, error: null };
    },
    from(table: string) {
      const tests: Array<(r: Row) => boolean> = [];
      let countOnly = false;
      let limitTo = Infinity;
      const all = () => (tables[table] ?? []).filter((r) => tests.every((t) => t(r)));
      const rows = () => all().slice(0, limitTo);
      const q = {
        select: (_cols?: string, opts?: { count?: string; head?: boolean }) => { countOnly = Boolean(opts?.head); return q; },
        eq: (c: string, v: unknown) => { tests.push((r) => r[c] === v); return q; },
        neq: (c: string, v: unknown) => { tests.push((r) => r[c] !== v); return q; },
        limit: (n: number) => { limitTo = n; return q; },
        in: (c: string, v: unknown[]) => { tests.push((r) => v.includes(r[c])); return q; },
        is: (c: string, v: unknown) => { tests.push((r) => (r[c] ?? null) === v); return q; },
        not: (c: string, op: string, v: string) => {
          expect(op).toBe("in");
          const list = v.replace(/[()]/g, "").split(",");
          tests.push((r) => !list.includes(String(r[c])));
          return q;
        },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (x: unknown) => unknown) =>
          Promise.resolve(countOnly ? { data: null, count: all().length, error: null } : { data: rows(), error: null }).then(resolve),
      };
      return q;
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => fakeSupabase(),
  createServiceClient: async () => fakeSupabase(),
}));

import { GET } from "@/app/api/members/quick-sheets/route";

const ctx = { params: Promise.resolve({}) } as never;
const call = (org = ORG) => GET(new Request(`https://t.test/api/members/quick-sheets?org_id=${org}`), ctx);
const member = (userId: string, role: string, status = "active", org = ORG) =>
  ({ org_id: org, user_id: userId, role, status, organizations: { settings: { platform_modules: { short_menu: true } } } });

beforeEach(() => {
  signedIn = "u-pres";
  rpcFails = false;
  tables = {
    platform_settings: [{ key: "feature_flags", value: { short_menu: true } }],
    organizations: [
      { id: ORG, settings: { platform_modules: { short_menu: true } } },
      { id: OTHER, settings: { platform_modules: { short_menu: true } } },
    ],
    org_members: [
      member("u-pres", "president"),
      member("u-sec", "secretary"),
      member("u-alex", "general_member"),
      member("u-blake", "general_member"),
      member("u-sus", "general_member", "suspended"),
      member("u-gone", "general_member", "removed"),
      member("u-invited", "general_member", "pending_invite"),
      member("u-other", "owner", "active", OTHER),
    ],
    profiles: [
      { id: "u-pres", full_name: "Pat President", avatar_url: null, email: "pat@x.test", phone: "555" },
      { id: "u-sec", full_name: "Sam Secretary", preferred_name: "Sam", avatar_url: "https://a.test/sam.png", email: "sam@x.test" },
      { id: "u-alex", full_name: "Alex Kim", avatar_url: null, phone: "555-1234" },
      { id: "u-blake", full_name: "Blake Ray", avatar_url: null },
      { id: "u-sus", full_name: "Sue Pended", avatar_url: null },
      { id: "u-gone", full_name: "Gone Member", avatar_url: null },
      { id: "u-other", full_name: "Other Chapter", avatar_url: null },
    ],
    member_profiles: [
      { org_id: ORG, user_id: null, membership_status: "active" },
      { org_id: ORG, user_id: null, membership_status: "new_member" },
      { org_id: ORG, user_id: null, membership_status: "alumni" },
      { org_id: ORG, user_id: "u-alex", membership_status: "active" },
      { org_id: OTHER, user_id: null, membership_status: "active" },
    ],
  };
});

describe("quick sheets for adding a member and messaging the chapter (#280)", () => {
  it("answers 404 while the short_menu switch is off for the platform", async () => {
    tables.platform_settings = [{ key: "feature_flags", value: { short_menu: false } }];
    expect((await call()).status).toBe(404);
  });

  it("answers 404 when this chapter hasn't been given the switch", async () => {
    tables.organizations[0].settings = {};
    expect((await call()).status).toBe(404);
  });

  it("gives an officer both sheets and the final count of who will see a post", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.canInvite).toBe(true);
    expect(body.canPost).toBe(true);
    // Everyone who can open the chapter in the app, not the poster, not removed or invited people.
    expect(body.audience.count).toBe(4);
    expect(body.audience.faces.map((f: { id: string }) => f.id).sort()).toEqual(["u-alex", "u-blake", "u-sec", "u-sus"]);
    expect(body.audience.faces.find((f: { id: string }) => f.id === "u-sec")).toEqual({ id: "u-sec", name: "Sam", avatarUrl: "https://a.test/sam.png" });
    // Members and new members on the roster with no account yet; not alumni, not another chapter.
    expect(body.audience.notJoined).toBe(2);
  });

  it("counts a big chapter in full but sends only a few faces", async () => {
    for (let i = 0; i < 40; i++) tables.org_members.push(member(`u-extra-${i}`, "general_member"));
    const body = await (await call()).json();
    expect(body.audience.count).toBe(44);
    expect(body.audience.faces.length).toBeLessThanOrEqual(8);
  });

  it("sends names and pictures only, never contact details", async () => {
    const body = await (await call()).json();
    for (const face of body.audience.faces) expect(Object.keys(face).sort()).toEqual(["avatarUrl", "id", "name"]);
    expect(JSON.stringify(body)).not.toMatch(/555|@x\.test/);
  });

  it("gives someone who manages the roster but can't post the add sheet only, with no audience", async () => {
    signedIn = "u-sec";
    const body = await (await call()).json();
    expect(body).toEqual({ canInvite: true, canPost: false, audience: null });
  });

  it("gives a plain member neither sheet and no list of people", async () => {
    signedIn = "u-alex";
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ canInvite: false, canPost: false, audience: null });
  });

  it("refuses a suspended member", async () => {
    signedIn = "u-sus";
    expect((await call()).status).toBe(403);
  });

  it("refuses an officer of another chapter", async () => {
    signedIn = "u-other";
    expect((await call()).status).toBe(403);
  });

  it("refuses someone signed out", async () => {
    signedIn = null;
    expect((await call()).status).toBe(401);
  });

  it("says so when access can't be checked, rather than guessing", async () => {
    rpcFails = true;
    expect((await call()).status).toBe(503);
  });
});
