import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleName } from "@/lib/permissions";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";
import { checkRouteAccess, ORG, OTHER_ORG, request, signInAs, type RouteAccess } from "./02-route-access";

let db: FakeDb;
const files = vi.hoisted(() => ({ uploaded: [] as string[], removed: [] as string[], refuse: false }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    ...fakeClient(db, "user"),
    storage: {
      from: () => ({
        upload: async (path: string) => { files.uploaded.push(path); return { data: { path }, error: null }; },
        remove: async (paths: string[]) => { files.removed.push(...paths); return { data: [], error: null }; },
        createSignedUrl: async (path: string) => (files.refuse ? { data: null, error: { message: "Object not found" } } : { data: { signedUrl: `https://files.test/${path}` }, error: null }),
      }),
    },
  }),
}));
import { GET as openPaper, POST as recordPaper } from "@/app/api/waivers/paper/route";
import { waiverSourceLabel } from "@/lib/sports-waiver-types";

const PLAYER = "22222222-2222-4222-8222-222222222222";
const [PAPER, SIGNED] = ["33333333-3333-4333-8333-333333333331", "33333333-3333-4333-8333-333333333332"];
function reset(): FakeDb {
  Object.assign(files, { uploaded: [], removed: [], refuse: false });
  db = createFakeDb();
  db.tables = {
    sports_waivers: [
      { id: PAPER, org_id: ORG, member_id: PLAYER, waiver_type: "medical", status: "completed", source: "paper", document_url: `${ORG}/waivers/a.jpg` },
      { id: SIGNED, org_id: ORG, member_id: PLAYER, waiver_type: "liability", status: "completed", source: "member", document_url: "/forms/f/fill" },
    ],
  };
  return db;
}
beforeEach(() => { reset(); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

const send = (extra: Record<string, string | Blob> = {}) => {
  const form = new FormData();
  for (const [key, value] of Object.entries({ org_id: ORG, member_id: PLAYER, waiver_type: "liability", file: new File(["x"], "signed.jpg", { type: "image/jpeg" }), ...extra })) form.set(key, value);
  return recordPaper(new Request("https://t.test/api", { method: "POST", body: form }));
};
const recorders: RoleName[] = ["owner", "president", "vice_president", "treasurer", "secretary", "risk_manager", "captain", "coach", "travel_coordinator", "safety_officer", "campus_rec_admin"];
const route: RouteAccess = { name: "record a paper copy", roles: recorders, seats: ["manage_waivers"], writes: ["sports_waivers"], call: () => send() };
describe(route.name, () => {
  checkRouteAccess(route, reset);

  it("keeps the file's path in the waivers folder", async () => {
    signInAs(db, "captain");
    expect((await send()).status).toBe(201);
    expect(files.uploaded[0]).toMatch(new RegExp(`^${ORG}/waivers/[0-9a-f-]{36}\\.jpg$`));
    expect(writesTo(db, "sports_waivers")[0].values).toMatchObject({ member_id: PLAYER, waiver_type: "liability", document_url: files.uploaded[0] });
  });

  it.each<[string, Record<string, string | Blob>]>([
    ["no file worth keeping", { file: new File([], "a.jpg", { type: "image/jpeg" }) }],
    ["another kind of file", { file: new File(["x"], "a.exe", { type: "application/x-msdownload" }) }],
    ["an unknown waiver", { waiver_type: "anything" }],
  ])("refuses %s", async (_what, extra) => {
    signInAs(db, "captain");
    expect((await send(extra)).status).toBe(400);
    expect(files.uploaded).toEqual([]);
  });

  it("takes the file back when the waiver isn't recorded", async () => {
    signInAs(db, "captain");
    db.failOn.add("sports_waivers.upsert");
    expect((await send()).status).toBe(500);
    expect(files.removed).toEqual(files.uploaded);
  });
});

it("signing one's own waiver sends no paper copy", async () => {
  signInAs(db, "captain");
  db.tables.member_profiles = [{ id: PLAYER, org_id: ORG, user_id: "u1" }];
  const res = await send();
  expect(res.status).toBe(400);
  expect((await res.json()).error).toBe("You can't record a paper copy of your own waiver. Sign it yourself, or ask another officer to record it.");
  expect(files.uploaded).toEqual([]);
  expect(writesTo(db, "sports_waivers")).toEqual([]);
});

describe("opening a paper copy", () => {
  const open = (id: string, org = ORG) => openPaper(request("GET", undefined, `?org_id=${org}&id=${id}`));
  it("goes to a short link", async () => {
    signInAs(db, "captain");
    const res = await open(PAPER);
    expect([res.status, res.headers.get("location")]).toEqual([307, `https://files.test/${ORG}/waivers/a.jpg`]);
  });
  it("is refused for a player's own signature, a hidden waiver, a refused file and another team", async () => {
    signInAs(db, "player");
    expect((await open(SIGNED)).status).toBe(404);
    files.refuse = true;
    expect((await open(PAPER)).status).toBe(502);
    files.refuse = false;
    db.hidden = ["sports_waivers"];
    expect((await open(PAPER)).status).toBe(404);
    signInAs(reset(), "captain", "active", OTHER_ORG);
    expect((await open(PAPER)).status).toBe(403);
  });
});

it("a paper copy is clearly marked", () => {
  expect(waiverSourceLabel({ source: "paper", recorded_by_name: "Sam Lee" })).toBe("Paper copy, recorded by Sam Lee");
  expect(waiverSourceLabel({ source: "member" })).toBe("Signed by the player");
  expect(waiverSourceLabel({})).toBe("Recorded before signatures were labeled");
});
