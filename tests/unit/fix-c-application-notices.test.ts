import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  notices: [] as Array<Record<string, unknown>>,
  emails: [] as string[][],
  before: "applied",
  emailWorks: true,
  email: "sam@example.test" as string | null,
  allowed: true,
  notifyThrows: false,
}));

vi.mock("@/lib/notifications", () => ({
  notify: async (input: Record<string, unknown>) => { if (state.notifyThrows) throw new Error("down"); state.notices.push(input); return {}; },
}));
vi.mock("@/lib/email", () => ({
  sendOneEmail: async (to: string, subject: string, html: string) => {
    state.emails.push([to, subject, html]);
    return state.emailWorks ? { ok: true } : { ok: false, error: "no" };
  },
}));
vi.mock("@/lib/api-org-role", () => ({
  requirePermission: async () => (state.allowed ? null : new Response(null, { status: 403 })),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    from(table: string) {
      let write: Record<string, unknown> | null = null;
      const q: Record<string, unknown> = {};
      q.select = q.eq = q.not = () => q;
      q.insert = q.update = (row: Record<string, unknown>) => { write = row; return q; };
      q.single = q.maybeSingle = async () => {
        if (table === "org_members") return { data: { organizations: { type: "general_org", name: "Chess <Club>" } }, error: null };
        if (!write) return { data: { status: state.before }, error: null };
        return { data: { id: "a1", email: state.email, full_name: "Sam", ...write }, error: null };
      };
      return q;
    },
  }),
}));

import { PATCH, POST } from "@/app/api/club/membership/route";

const send = (method: string, body: object) => new Request("http://t.test/api", { method, body: JSON.stringify(body) });
const add = () => POST(send("POST", { orgId: "o1", fullName: "Sam", email: "sam@example.test" }));
const decide = (status: string) => PATCH(send("PATCH", { id: "a1", orgId: "o1", status }));

beforeEach(() => Object.assign(state, { notices: [], emails: [], before: "applied", emailWorks: true, email: "sam@example.test", allowed: true, notifyThrows: false }));

describe("a new application", () => {
  it("tells the officers who can act on it, not the one who added it", async () => {
    expect((await add()).status).toBe(200);
    expect(state.notices[0]).toMatchObject({ orgId: "o1", to: { permission: "edit_roster" }, excludeUserIds: ["me"], link: "/club/membership" });
    expect(state.emails).toEqual([]);
  });

  it("is still saved when the alert can't be sent", async () => {
    state.notifyThrows = true;
    expect((await add()).status).toBe(200);
  });

  it("tells nobody when it is refused", async () => {
    state.allowed = false;
    expect((await add()).status).toBe(403);
    expect(state.notices).toEqual([]);
  });
});

describe("a decision", () => {
  it.each(["accepted", "declined", "waitlisted"])("is emailed to the applicant: %s", async (status) => {
    const res = await decide(status);
    expect((await res.json()).applicantTold).toBe(true);
    expect(state.emails).toHaveLength(1);
    expect(state.emails[0][0]).toBe("sam@example.test");
    expect(state.emails[0][2]).toContain("Chess &lt;Club&gt;");
  });

  it("is not sent again when the status hasn't changed, or for a step that decides nothing", async () => {
    state.before = "accepted";
    await decide("accepted");
    await decide("interview");
    expect(state.emails).toEqual([]);
  });

  it.each([["there is no address", { email: null }], ["the email fails", { emailWorks: false }]])(
    "says the applicant wasn't told when %s", async (_why, change) => {
      Object.assign(state, change);
      const res = await decide("accepted");
      expect(res.status).toBe(200);
      expect((await res.json()).applicantTold).toBe(false);
    });
});
