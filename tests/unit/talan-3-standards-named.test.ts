import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";

let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => fakeClient(db, "user"),
  createServiceClient: async () => fakeClient(db, "service"),
}));

import { GET, PATCH, POST } from "@/app/api/standards/cases/route";
import { GET as listObligations, PATCH as setObligation, POST as addObligation } from "@/app/api/standards/obligations/route";

const id = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`;
const ORG = "11111111-1111-4111-8111-111111111111";
const ME = id(1);
const MEMBER = id(2);
const FRIEND = id(3);
const ABOUT_ME = id(11);
const NAMES_ME = id(12);
const OTHER = id(13);
const TODO_MINE = id(21);
const TODO_OTHER = id(22);

const send = (body: Record<string, unknown>) =>
  new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ orgId: ORG, ...body }) });
const list = () => GET(new Request(`https://t.test/api?org_id=${ORG}`));
const signInAs = (role: string, status = "active") => {
  db.tables.org_members = [{ org_id: ORG, user_id: "u1", role, status, organizations: { settings: {} } }];
};
const row = (caseId: string) => db.tables.standards_cases.find((c) => c.id === caseId)!;

beforeEach(() => {
  db = createFakeDb();
  db.tables = {
    member_profiles: [{ id: ME, org_id: ORG, user_id: "u1" }, { id: MEMBER, org_id: ORG, user_id: "u2" }, { id: FRIEND, org_id: ORG, user_id: "u3" }],
    standards_cases: [
      { id: ABOUT_ME, org_id: ORG, respondent_id: ME, status: "open" },
      { id: NAMES_ME, org_id: ORG, respondent_id: MEMBER, named_member_ids: [ME], status: "open" },
      { id: OTHER, org_id: ORG, respondent_id: MEMBER, named_member_ids: [], panel_member_ids: [FRIEND], status: "open" },
    ],
    sanction_obligations: [
      { id: TODO_MINE, org_id: ORG, case_id: NAMES_ME, status: "open" },
      { id: TODO_OTHER, org_id: ORG, case_id: OTHER, status: "open" },
    ],
  };
  signInAs("standards_chair");
});

describe("an officer named in a case", () => {
  it("does not get it in the list", async () => {
    expect((await (await list()).json()).map((c: { id: string }) => c.id)).toEqual([OTHER]);
  });

  it.each([ABOUT_ME, NAMES_ME])("can't decide it or work on its obligations", async (caseId) => {
    const answers = [
      await PATCH(send({ caseId, status: "closed" })),
      await PATCH(send({ caseId, namedMemberIds: [] })),
      await listObligations(new Request(`https://t.test/api?org_id=${ORG}&case_id=${caseId}`)),
      await addObligation(send({ caseId, kind: "fine", description: "Fine", amount: 10 })),
    ];
    for (const res of answers) {
      expect(res.status).toBe(404);
      expect((await res.json()).error).toMatch(/another officer/);
    }
    expect((await setObligation(send({ id: TODO_MINE, status: "done" }))).status).toBe(404);
    expect(db.writes).toHaveLength(0);
  });

  it("can't record one that names them", async () => {
    expect((await POST(send({ description: "x", respondentId: ME }))).status).toBe(403);
    expect((await POST(send({ description: "x", respondentId: MEMBER, namedMemberIds: [ME] }))).status).toBe(403);
    expect((await PATCH(send({ caseId: OTHER, namedMemberIds: [ME] }))).status).toBe(403);
    expect(db.writes).toHaveLength(0);
  });

  it("is refused when the roster can't be read", async () => {
    db.failOn.add("member_profiles.select");
    expect((await list()).status).toBe(500);
    expect((await PATCH(send({ caseId: ABOUT_ME, status: "closed" }))).status).toBe(500);
    expect(db.writes).toHaveLength(0);
  });
});

describe("another officer", () => {
  it("decides the case", async () => {
    expect((await PATCH(send({ caseId: OTHER, status: "resolved" }))).status).toBe(200);
    expect(row(OTHER).status).toBe("resolved");
    expect((await setObligation(send({ id: TODO_OTHER, status: "done" }))).status).toBe(200);
  });

  it("records the people named, once each, without the respondent", async () => {
    const res = await POST(send({ description: "Late", respondentId: MEMBER, namedMemberIds: [FRIEND, FRIEND, MEMBER] }));
    expect(res.status).toBe(201);
    expect(writesTo(db, "standards_cases")[0].values).toMatchObject({ respondent_id: MEMBER, named_member_ids: [FRIEND] });
    expect(JSON.stringify(writesTo(db, "audit_logs")[0].values)).not.toContain(MEMBER);
  });

  it("names people later, and they no longer meet with the respondent", async () => {
    expect((await PATCH(send({ caseId: OTHER, namedMemberIds: [FRIEND] }))).status).toBe(200);
    expect(row(OTHER)).toMatchObject({ named_member_ids: [FRIEND], panel_member_ids: [] });
  });

  it("chooses people from this chapter's roster who aren't named to run the meeting", async () => {
    expect((await POST(send({ description: "x", respondentId: MEMBER, panelMemberIds: [MEMBER] }))).status).toBe(400);
    expect((await POST(send({ description: "x", namedMemberIds: [id(99)] }))).status).toBe(400);
    expect((await PATCH(send({ caseId: OTHER, namedMemberIds: [id(99)] }))).status).toBe(400);
    expect(writesTo(db, "standards_cases")).toHaveLength(0);
  });

  it("opens a case from an incident with no one named yet", async () => {
    const res = await POST(send({ description: "From incident report", caseType: "conduct", incidentReportId: id(50) }));
    expect(res.status).toBe(201);
    expect(writesTo(db, "standards_cases")[0].values).not.toHaveProperty("named_member_ids");
  });
});

it.each([["general_member", "active"], ["social_chair", "active"], ["advisor", "suspended"]])("a %s who is %s can't change cases", async (role, status) => {
  signInAs(role, status);
  expect((await POST(send({ description: "x" }))).status).toBe(403);
  expect((await PATCH(send({ caseId: OTHER, status: "closed" }))).status).toBe(403);
  expect(db.writes).toHaveLength(0);
});

it("a signed-out person is asked to sign in", async () => {
  db.userId = null;
  expect((await list()).status).toBe(401);
  expect((await PATCH(send({ caseId: OTHER, status: "closed" }))).status).toBe(401);
});
