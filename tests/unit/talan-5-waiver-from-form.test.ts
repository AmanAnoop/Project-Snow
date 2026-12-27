import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { ORG, signInAs } from "./02-route-access";

/** Signing a team waiver's form saves the answers and the waiver, or neither. */
let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient(db, "user"), createServiceClient: async () => fakeClient(db, "service") }));
const { POST } = await import("@/app/api/forms/responses/route");

const send = () => POST(new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ formId: "f1", formRevision: "r1", responses: { a: "x" }, signature: "data:image/png;base64,x" }) }));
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

  it("doesn't bring back a waiver an officer took back", async () => {
    await send();
    rows("sports_waivers")[0].status = "missing";
    expect((await send()).status).toBe(409);
    expect(rows("sports_waivers")[0].status).toBe("missing");
  });
});
