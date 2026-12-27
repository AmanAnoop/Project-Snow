import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { ORG, signInAs } from "./02-route-access";

/** Signing a team waiver's form saves the answers and the waiver, or neither. */
let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient(db, "user"), createServiceClient: async () => fakeClient(db, "service") }));
const { POST } = await import("@/app/api/forms/responses/route");
const { GET: openForm } = await import("@/app/api/forms/[formId]/route");

const send = (...signature: [string?]) => POST(new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ formId: "f1", formRevision: "r1", responses: { a: "x" }, signature: signature.length ? signature[0] : "data:image/png;base64,x" }) }));
const open = () => openForm(new Request("https://t.test/api"), { params: Promise.resolve({ formId: "f1" }) });
const rows = (table: string) => db.tables[table] ?? [];
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  db = createFakeDb();
  signInAs(db, "player");
  db.tables.forms = [{ id: "f1", org_id: ORG, type: "travel_authorization", title: "Travel", revision: "r1" }];
  db.tables.member_profiles = [{ id: "p1", org_id: ORG, user_id: "u1", forms_completed: 0 }];
});

describe("signing a team waiver", () => {
  it("saves the answers and the waiver", async () => {
    expect((await send()).status).toBe(201);
    expect(rows("form_responses")).toHaveLength(1);
    expect(rows("sports_waivers")).toMatchObject([{ member_id: "p1", waiver_type: "travel_authorization", status: "completed" }]);
    expect((await send()).status).toBe(409);
  });

  it("says when the waiver wasn't saved, and signing again works", async () => {
    db.failOn.add("sports_waivers.upsert");
    const res = await send();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Your signature wasn't saved. Try again." });
    expect(rows("form_responses")).toEqual([]);
    expect(rows("member_profiles")[0].forms_completed).toBe(0);
    db.failOn.clear();
    expect((await send()).status).toBe(201);
    expect(rows("sports_waivers")).toHaveLength(1);
    expect(rows("member_profiles")[0].forms_completed).toBe(1);
  });

  it("finishes the waiver when the answers couldn't be taken back either", async () => {
    db.failOn.add("sports_waivers.upsert").add("form_responses.delete");
    expect((await send()).status).toBe(500);
    db.failOn.clear();
    expect((await send()).status).toBe(200);
    expect(rows("form_responses")).toHaveLength(1);
    expect(rows("sports_waivers")).toHaveLength(1);
    expect(rows("member_profiles")[0].forms_completed).toBe(1);
  });

  it("asks for a new signature when an officer took the waiver back, or it ended", async () => {
    await send();
    for (const over of [{ status: "missing" }, { status: "completed", expires_at: "2020-01-01T00:00:00+00:00" }]) {
      Object.assign(rows("sports_waivers")[0], { expires_at: null }, over);
      const before = rows("form_responses").length;
      expect((await (await open()).json()).alreadySubmitted).toBe(false);
      expect((await send()).status).toBe(201);
      expect(rows("form_responses")).toHaveLength(before + 1);
    }
    // Still one form done.
    expect(rows("member_profiles")[0].forms_completed).toBe(1);
  });

  it("refuses a travel authorization without a signature, before anything is saved", async () => {
    for (const signature of [undefined, "", "  "]) {
      const res = await send(signature);
      expect([res.status, (await res.json()).error]).toEqual([400, expect.stringContaining("needs your signature")]);
    }
    expect(rows("form_responses")).toEqual([]);
    expect(rows("sports_waivers")).toEqual([]);
    expect(rows("member_profiles")[0].forms_completed).toBe(0);
  });
});
