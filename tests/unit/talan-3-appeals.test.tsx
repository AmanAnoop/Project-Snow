// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { ORG, request, signInAs } from "./02-route-access";

// Who may file and who may answer is decided by the database (talan_3_standards_appeals.test.sql).
let db: FakeDb;
let answers: Record<string, { data?: unknown; error?: unknown }>;
let asked: Array<{ fn: string; args: unknown }>;
const told = vi.hoisted(() => ({ list: [] as Array<Record<string, unknown>> }));
vi.mock("@/lib/notifications", () => ({ createNotification: async (_db: unknown, notice: Record<string, unknown>) => { told.list.push(notice); } }));
vi.mock("@/lib/supabase/server", () => {
  const client = (kind: "user" | "service") => {
    const base = fakeClient(db, kind);
    return { ...base, rpc: async (fn: string, args: Record<string, string>) => {
      if (!(fn in answers)) return base.rpc(fn, args);
      asked.push({ fn, args });
      return { data: null, error: null, ...answers[fn] };
    } };
  };
  return { createClient: async () => client("user"), createServiceClient: async () => client("service") };
});
import { GET, PATCH, POST } from "@/app/api/standards/appeals/route";
import { PATCH as changeCase } from "@/app/api/standards/cases/route";
import { CaseAppeal } from "@/components/standards/case-appeal";
import { MyDecisions } from "@/components/standards/my-decisions";

const CASE = "33333333-3333-4333-8333-333333333333";
const APPEAL = "44444444-4444-4444-8444-444444444444";
beforeEach(() => {
  db = createFakeDb(); answers = {}; asked = []; told.list = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
  signInAs(db, "general_member");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the appeals route", () => {
  it("gives a member their own decisions, through the function that leaves the case out", async () => {
    answers.my_standards_appeals = { data: [{ case_id: CASE, decided_on: "2026-12-01", body: null }] };
    expect(await (await GET(request("GET", undefined, `?org_id=${ORG}`))).json()).toEqual({ mine: [{ case_id: CASE, decided_on: "2026-12-01", body: null }] });
    expect(asked).toEqual([{ fn: "my_standards_appeals", args: { p_org_id: ORG } }]);
  });
  it("files an appeal, and passes on why it can't", async () => {
    answers.file_standards_appeal = { data: APPEAL };
    expect((await POST(request("POST", { orgId: ORG, caseId: CASE, body: "  I was not there " }))).status).toBe(201);
    expect(asked).toEqual([{ fn: "file_standards_appeal", args: { p_case_id: CASE, p_body: "I was not there" } }]);
    answers.file_standards_appeal = { error: { code: "P0001", message: "This decision was already appealed." } };
    const res = await POST(request("POST", { orgId: ORG, caseId: CASE, body: "x" }));
    expect([res.status, (await res.json()).error]).toEqual([400, "This decision was already appealed."]);
    expect((await POST(request("POST", { orgId: ORG, caseId: CASE, body: " " }))).status).toBe(400);
  });
  it("tells the member when it is answered, without saying what about", async () => {
    signInAs(db, "president");
    db.tables.member_profiles = [{ id: "mp", org_id: ORG, user_id: "u9" }];
    answers.answer_standards_appeal = { data: { id: APPEAL, member_id: "mp", decision: "changed", answer: "Private answer" } };
    expect((await PATCH(request("PATCH", { orgId: ORG, appealId: APPEAL, decision: "changed", answer: "Private answer" }))).status).toBe(200);
    expect(told.list).toMatchObject([{ userId: "u9", orgId: ORG, link: "/standards/mine" }]);
    expect(JSON.stringify(told.list)).not.toContain("Private");
  });
  it("says so when the reviewer took part in the decision", async () => {
    signInAs(db, "standards_chair");
    const message = "You took part in this decision, so another officer has to review the appeal.";
    answers.answer_standards_appeal = { error: { code: "42501", message } };
    const res = await PATCH(request("PATCH", { orgId: ORG, appealId: APPEAL, decision: "upheld", answer: "No" }));
    expect([res.status, (await res.json()).error]).toEqual([403, message]);
    expect(told.list).toEqual([]);
  });
  it("no longer lets a case be marked appealed without an appeal", async () => {
    signInAs(db, "standards_chair");
    db.tables.standards_cases = [{ id: CASE, org_id: ORG, status: "resolved" }];
    expect((await changeCase(request("PATCH", { orgId: ORG, caseId: CASE, status: "appealed" }))).status).toBe(400);
  });
});

/** Answers each call by method, and keeps what was sent. */
const server = (byMethod: Record<string, () => Response>) => {
  const f = vi.fn(async (_url: string, init?: RequestInit) => byMethod[init?.method ?? "GET"]());
  vi.stubGlobal("fetch", f);
  return () => f.mock.calls.filter(([, init]) => init?.method && init.method !== "GET").map(([, init]) => JSON.parse(String(init!.body)));
};

describe("a member's decisions", () => {
  it("can be appealed once, and then show the status and the answer", async () => {
    let row: object = { case_id: CASE, decided_on: "2026-12-01", body: null, filed_at: null, answer_by: null, decision: null, answer: null, answered_at: null };
    const sent = server({ GET: () => Response.json({ mine: [row] }), POST: () => { row = { ...row, body: "I was not there", filed_at: "2026-12-02T00:00:00Z", answer_by: "2026-12-16" }; return Response.json({ id: APPEAL }, { status: 201 }); } });
    render(<MyDecisions orgId={ORG} />);
    fireEvent.change(await screen.findByLabelText("Why you're appealing"), { target: { value: "I was not there" } });
    fireEvent.click(screen.getByRole("button", { name: "Appeal this decision" }));
    expect(await screen.findByText(/Waiting for an answer by Dec 16, 2026/)).toBeTruthy();
    expect(sent()).toEqual([{ orgId: ORG, caseId: CASE, body: "I was not there" }]);
    expect(screen.queryByLabelText("Why you're appealing")).toBeNull();
  });
  it("show nothing when there are none, and say when they didn't load", async () => {
    server({ GET: () => Response.json({ mine: [] }) });
    const { container, unmount } = render(<MyDecisions orgId={ORG} />);
    await waitFor(() => expect(container.textContent).toBe(""));
    unmount();
    server({ GET: () => new Response(null, { status: 500 }) });
    render(<MyDecisions orgId={ORG} />);
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't load");
  });
});

describe("an officer's side", () => {
  const waiting = { id: APPEAL, body: "I was not there", answer_by: "2026-12-16", decision: null, answer: null, reviewer_name: null };
  it("answers with a decision and words for the member", async () => {
    const sent = server({ GET: () => Response.json({ appeal: waiting, canReview: true }), PATCH: () => Response.json({}) });
    const onChange = vi.fn();
    render(<CaseAppeal orgId={ORG} caseId={CASE} status="appealed" onChange={onChange} />);
    fireEvent.change(await screen.findByLabelText("Decision"), { target: { value: "changed" } });
    fireEvent.change(screen.getByLabelText("Answer to the member"), { target: { value: "Half the hours" } });
    fireEvent.click(screen.getByRole("button", { name: "Send the answer" }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(sent()).toEqual([{ orgId: ORG, appealId: APPEAL, decision: "changed", answer: "Half the hours" }]);
  });
  it("leaves it to someone else when they took part in the decision", async () => {
    server({ GET: () => Response.json({ appeal: waiting, canReview: false }) });
    render(<CaseAppeal orgId={ORG} caseId={CASE} status="appealed" onChange={vi.fn()} />);
    expect(await screen.findByText(/another officer has to review/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send the answer" })).toBeNull();
  });
});
