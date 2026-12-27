// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleName } from "@/lib/permissions";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";
import { checkRouteAccess, ORG, request, signInAs, type RouteAccess } from "./02-route-access";

// Which version an answer belongs to is decided by the database (talan_3_form_versions.test.sql).
let db: FakeDb;
const asked = vi.hoisted(() => ({ forms: [] as string[], conflict: false }));
vi.mock("@/lib/supabase/server", () => {
  const client = (kind: "user" | "service") => {
    const real = fakeClient(db, kind);
    return {
      ...real,
      from: (table: string) => {
        const query = real.from(table);
        if (table === "form_responses" && asked.conflict) {
          query.insert = () => ({ select: () => ({ single: async () => ({ data: null, error: { code: "PT409", message: "This form changed while you were filling it in. Reload the page to see what is new, then sign it." } }) }) }) as never;
        }
        // A row read earlier doesn't change when the table does.
        const single = query.single;
        query.single = async () => { const r = await single(); return { ...r, data: r.data && { ...r.data } }; };
        return query;
      },
      rpc: async (fn: string, args: { p_form_id?: string; p_org_id?: string }) => {
        if (fn !== "request_new_signatures") return real.rpc(fn, args);
        asked.forms.push(args.p_form_id!);
        return { data: 2, error: null };
      },
    };
  };
  return { createClient: async () => client("user"), createServiceClient: async () => client("service") };
});
vi.mock("@/lib/activity", () => ({ logActivity: async () => {} }));
vi.mock("@/lib/forms-required-sync", () => ({ syncFormsRequiredCount: async () => {} }));

import { GET as openForm } from "@/app/api/forms/[formId]/route";
import { POST as askAgain } from "@/app/api/forms/[formId]/new-signatures/route";
import { PATCH as changeForm } from "@/app/api/forms/route";
import { GET as readAnswers, POST as answer } from "@/app/api/forms/responses/route";
import { FormResponsesPanel } from "@/components/forms/form-responses-panel";
import { SignAgainDialog } from "@/components/forms/sign-again-dialog";
import { SignedFormView } from "@/components/forms/signed-form-view";

const FORM = "22222222-2222-4222-8222-222222222222";
const OLD_FIELDS = [{ id: "1", label: "I will not haze", type: "checkbox" }, { id: "2", label: "Name", type: "text" }];
const NEW_FIELDS = [{ id: "1", label: "I will pay $500", type: "checkbox" }, { id: "3", label: "Phone", type: "text" }];
const ctx = { params: Promise.resolve({ formId: FORM }) };
function reset(): FakeDb {
  Object.assign(asked, { forms: [], conflict: false });
  db = createFakeDb();
  db.tables = {
    forms: [{ id: FORM, org_id: ORG, title: "Pledge, new", description: "New words", type: "general", fields: NEW_FIELDS, is_required: true, version: 2 }],
    form_versions: [
      { form_id: FORM, version: 1, title: "Pledge", description: "Old words", fields: OLD_FIELDS },
      { form_id: FORM, version: 2, title: "Pledge, new", description: "New words", fields: NEW_FIELDS },
    ],
    member_profiles: [{ id: "me", org_id: ORG, user_id: "u1", forms_completed: 1 }],
    form_responses: [
      { id: "r1", form_id: FORM, member_id: "me", form_version: 1, superseded_at: null, submitted_at: "2026-10-01T12:00:00Z", responses: { 1: true, 2: "Pat" }, signature: "data:image/png;base64,x", member_profiles: { full_name: "Pat", email: "p@test.local" } },
    ],
  };
  return db;
}
beforeEach(() => { reset(); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const open = async () => (await openForm(request("GET"), ctx)).json();

describe("what someone signed", () => {
  beforeEach(() => signInAs(db, "general_member"));

  it("keeps the words and questions it had then", async () => {
    const body = await open();
    expect(body.alreadySubmitted).toBe(true);
    expect(body.signed).toMatchObject({ version: 1, title: "Pledge", description: "Old words", fields: OLD_FIELDS, answers: { 1: true, 2: "Pat" }, current: true });
    expect(body.form.title).toBe("Pledge, new");
    render(<SignedFormView signed={body.signed} changedSince />);
    expect(screen.getByText("I will not haze")).toBeTruthy();
    expect(screen.queryByText("I will pay $500")).toBeNull();
    expect(screen.getByText(/The form has changed since/)).toBeTruthy();
  });

  it("still shows after a new signature was asked for, and the form opens to sign again", async () => {
    db.tables.form_responses[0].superseded_at = "2026-12-01T00:00:00Z";
    const body = await open();
    expect(body.alreadySubmitted).toBe(false);
    expect(body.signed).toMatchObject({ version: 1, current: false });
    const res = await answer(request("POST", { formId: FORM, formVersion: 2, responses: { 1: true } }));
    expect(res.status).toBe(201);
    expect(writesTo(db, "form_responses")[0].values).toMatchObject({ form_version: 2, member_id: "me" });
  });

  it("can't be signed twice while it counts", async () => {
    expect((await answer(request("POST", { formId: FORM, formVersion: 2, responses: { 1: true } }))).status).toBe(409);
    expect(writesTo(db, "form_responses")).toEqual([]);
  });

  it("asks for a reload when the form changed while it was open", async () => {
    db.tables.form_responses = [];
    asked.conflict = true;
    const res = await answer(request("POST", { formId: FORM, formVersion: 1, responses: { 1: true } }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("This form changed while you were filling it in.");
  });

  it("is an error, not an unsigned form, when it can't be read", async () => {
    db.failOn.add("form_responses.select");
    expect((await openForm(request("GET"), ctx)).status).toBe(500);
  });
});

describe("changing a signed form", () => {
  beforeEach(() => signInAs(db, "secretary"));
  /** The database moves the version on when the words changed. */
  const change = async (moves: boolean) => {
    const form = db.tables.forms[0];
    form.version = 1;
    if (moves) Object.defineProperty(form, "title", { get: () => "Pledge, new", set() { form.version = 2; }, enumerable: true, configurable: true });
    return (await changeForm(request("PATCH", moves ? { id: FORM, title: "Pledge, new" } : { id: FORM, dueDate: "2027-01-01" }))).json();
  };
  it("tells the officer how many people signed the earlier version", async () => {
    expect((await change(true)).signedEarlierVersion).toBe(1);
  });
  it("doesn't ask when only the due date changed", async () => {
    expect((await change(false)).signedEarlierVersion).toBeUndefined();
  });

  it("keeps the signatures unless the officer asks for new ones", async () => {
    const fetched = vi.fn(async (..._args: unknown[]) => Response.json({ asked: 3 }));
    vi.stubGlobal("fetch", fetched);
    const onClose = vi.fn();
    render(<SignAgainDialog orgId={ORG} form={{ id: FORM, title: "Pledge", signed: 3 }} onClose={onClose} />);
    expect(screen.getByText(/3 people signed/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep their signatures" }));
    expect(onClose).toHaveBeenCalledWith(false);
    expect(fetched).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Ask for new signatures" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(fetched.mock.calls[0][0]).toBe(`/api/forms/${FORM}/new-signatures`);
  });
});

const managers: RoleName[] = ["owner", "president", "vice_president", "treasurer", "secretary", "risk_manager", "philanthropy_chair", "nme_chair", "advisor", "captain"];
const route: RouteAccess = { name: "ask for new signatures", roles: managers, seats: ["manage_forms", "manage_org_settings", "manage_documents"], call: () => askAgain(request("POST", { orgId: ORG }), ctx) };
describe(route.name, () => {
  checkRouteAccess(route, reset);
  it("asks nobody for another chapter's form", async () => {
    signInAs(db, "secretary");
    db.tables.forms[0].org_id = "99999999-9999-4999-8999-999999999999";
    expect((await askAgain(request("POST", { orgId: ORG }), ctx)).status).toBe(404);
    expect(asked.forms).toEqual([]);
  });
});

describe("the officer's answers", () => {
  const two = () => {
    db.tables.form_responses[0].superseded_at = "2026-12-01T00:00:00Z";
    db.tables.form_responses.push({ id: "r2", form_id: FORM, member_id: "x", form_version: 2, superseded_at: null, submitted_at: "2026-12-02T12:00:00Z", responses: { 1: false, 3: "555" }, signature: null, member_profiles: { full_name: "Sam", email: "s@test.local" } });
    signInAs(db, "secretary");
  };
  it("the file gives each answer only the questions it was given to", async () => {
    two();
    const res = await readAnswers(request("GET", undefined, `?org_id=${ORG}&form_id=${FORM}&export=csv`));
    const lines = (await res.text()).replace("\uFEFF", "").split("\r\n").map((l) => l.split(",").map((c) => c.replace(/^"|"$/g, "")));
    expect(lines[0]).toEqual(["Member", "Email", "Submitted at", "Version", "I will pay $500", "Phone", "I will not haze", "Name", "Signed"]);
    expect(lines[1].slice(3)).toEqual(["1", "", "", "yes", "Pat", "yes", " asked to sign again"]);
    expect(lines[2].slice(3)).toEqual(["2", "no", "555", "", "", "no"]);
  });

  it("the screen shows one version at a time, with its own questions", async () => {
    two();
    const body = await (await readAnswers(request("GET", undefined, `?org_id=${ORG}&form_id=${FORM}`))).json();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(body)));
    render(<FormResponsesPanel orgId={ORG} forms={[db.tables.forms[0] as never]} />);
    fireEvent.change(screen.getByLabelText("Form"), { target: { value: FORM } });
    expect((await screen.findAllByText("I will pay $500")).length).toBeGreaterThan(0);
    expect(screen.queryByText("I will not haze")).toBeNull();
    fireEvent.change(screen.getByLabelText("Version"), { target: { value: "1" } });
    expect(screen.getAllByText("I will not haze").length).toBeGreaterThan(0);
    expect(screen.queryByText("I will pay $500")).toBeNull();
    expect(screen.getByText("Asked to sign again")).toBeTruthy();
  });
});
