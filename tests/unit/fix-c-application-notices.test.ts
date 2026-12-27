import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  notices: [] as Array<Record<string, unknown>>,
  emails: [] as string[][],
  before: "applied",
  emailWorks: true,
  email: "sam@example.test" as string | null,
  allowed: true,
  notifyThrows: false,
  on: true as unknown,
  calls: [] as unknown[],
  setting: "",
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
    rpc: async (name: string, args: unknown) => {
      state.calls.push([name, args]);
      return name === "has_permission" ? { data: state.allowed, error: null }
        : { data: null, error: state.setting === "refused" ? { code: "42501", message: "no" } : null };
    },
    from(table: string) {
      let write: Record<string, unknown> | null = null;
      const where: Record<string, unknown> = {};
      const q: Record<string, unknown> = {};
      q.select = q.not = () => q;
      q.eq = (column: string, value: unknown) => { where[column] = value; return q; };
      q.insert = q.update = (row: Record<string, unknown>) => { write = row; return q; };
      q.single = q.maybeSingle = async () => {
        if (table === "org_members") return { data: { organizations: { type: "general_org", name: "Chess <Club>", settings: { email_applicants: state.on } } }, error: null };
        if (table === "organizations") return { data: { name: "Chess <Club>", settings: { email_applicants: state.on } }, error: null };
        if (!write) return { data: { status: state.before }, error: null };
        if ("status" in where && where.status !== state.before) return { data: null, error: null };
        if (typeof write.status === "string" && "status" in where) state.before = write.status;
        return { data: { id: "a1", email: state.email, full_name: "Sam", ...write }, error: null };
      };
      return q;
    },
  }),
}));

import { PATCH, POST } from "@/app/api/club/membership/route";
import { GET as emailsSetting, PUT as setEmails } from "@/app/api/club/membership/emails/route";

const send = (method: string, body: object) => new Request("http://t.test/api", { method, body: JSON.stringify(body) });
const add = () => POST(send("POST", { orgId: "o1", fullName: "Sam", email: "sam@example.test" }));
const decide = (status: string, seen = state.before) => PATCH(send("PATCH", { id: "a1", orgId: "o1", status, seen }));

beforeEach(() => Object.assign(state, { notices: [], emails: [], before: "applied", emailWorks: true, email: "sam@example.test", allowed: true, notifyThrows: false, on: true, calls: [], setting: "" }));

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

describe("the chapter's choice", () => {
  it.each([undefined, false, "true"])("sends nothing while it is %j", async (value) => {
    state.on = value;
    const res = await decide("accepted");
    expect(res.status).toBe(200);
    expect(await res.json()).not.toHaveProperty("applicantTold");
    expect(state.emails).toEqual([]);
  });

  const read = () => emailsSetting(new Request("http://t.test/api?org_id=o1"));

  it("shows exactly what each decision sends", async () => {
    state.on = false;
    const body = await (await read()).json();
    expect(body).toMatchObject({ on: false, canChange: true });
    await (async () => { state.on = true; await decide("accepted"); })();
    const accepted = body.preview.find((p: { status: string }) => p.status === "accepted");
    expect(accepted.subject).toBe(state.emails[0][1]);
    expect(state.emails[0][2]).toContain("Your application was accepted.");
    expect(accepted.text).toBe("Chess <Club>: Your application was accepted.");
    expect(body.preview).toHaveLength(3);
  });

  it("is saved through the database for the chapter named", async () => {
    expect((await setEmails(send("PUT", { orgId: "o1", on: true }))).status).toBe(200);
    expect(state.calls).toContainEqual(["set_applicant_emails", { p_org_id: "o1", p_on: true }]);
  });

  it("is refused to someone who can't edit chapter settings, and to anything but yes or no", async () => {
    state.setting = "refused";
    expect((await setEmails(send("PUT", { orgId: "o1", on: true }))).status).toBe(403);
    expect((await setEmails(send("PUT", { orgId: "o1", on: "yes" }))).status).toBe(400);
  });
});

describe("two officers answering at once", () => {
  it.each([["the same way", "accepted"], ["differently", "declined"]])("sends one email when they answer %s", async (_how, second) => {
    const answers = await Promise.all([decide("accepted", "applied"), decide(second, "applied")]);
    expect(answers.map((r) => r.status)).toEqual([200, 409]);
    expect((await answers[1].json()).error).toMatch(/someone else/i);
    expect(state.emails).toHaveLength(1);
    expect(state.emails[0][2]).toContain("was accepted");
    expect(state.before).toBe("accepted");
  });

  it("sends one even when neither says what it saw", async () => {
    const bare = () => PATCH(send("PATCH", { id: "a1", orgId: "o1", status: "accepted" }));
    const answers = await Promise.all([bare(), bare()]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(state.emails).toHaveLength(1);
  });
});
