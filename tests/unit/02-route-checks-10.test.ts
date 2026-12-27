import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleName } from "@/lib/permissions";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { checkRouteAccess, ORG, request, type RouteAccess } from "./02-route-access";

let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient(db, "user"), createServiceClient: async () => fakeClient(db, "service") }));
import { POST as announce } from "@/app/api/feed/announcement/route";
import { POST as feedPhoto } from "@/app/api/feed/photo/route";
import { PATCH as interests } from "@/app/api/members/interests/route";
import { PATCH as settings } from "@/app/api/org/settings/route";
import { denyWaiverRecording } from "@/lib/waiver-access";

const MEMBER = "22222222-2222-4222-8222-222222222222";
function reset(): FakeDb {
  db = createFakeDb();
  db.tables = {
    organizations: [{ id: ORG, type: "fraternity", settings: { reimbursement_exec_threshold: 250 }, invite_code: "OLD" }],
    profiles: [{ id: "u1", full_name: "Sam" }],
    member_profiles: [{ id: MEMBER, org_id: ORG, user_id: "u2" }],
  };
  return db;
}
beforeEach(() => { reset(); });

/** The roles these let in before, when each route kept its own list. */
const officers: RoleName[] = ["owner", "president", "vice_president", "treasurer", "secretary", "social_chair", "recruitment_chair", "risk_manager", "philanthropy_chair", "alumni_chair", "nme_chair", "standards_chair", "pr_chair", "advisor", "captain", "co_captain", "coach", "travel_coordinator", "equipment_manager", "safety_officer"];
const routes: RouteAccess[] = [
  { name: "post a photo to the feed", roles: [...officers, "tryout_coordinator"], seats: ["post_to_feed"], writes: ["photos"], call: () => feedPhoto(request("POST", { orgId: ORG, storagePath: `${ORG}/a.jpg` })) },
  // The database already asked for this. The treasurer and advisor were on the route's list, and the database refused them.
  { name: "post an announcement to the feed", roles: ["owner", "president", "vice_president", "secretary", "social_chair", "recruitment_chair", "risk_manager", "philanthropy_chair", "nme_chair", "pr_chair", "captain", "co_captain", "coach"], seats: ["send_announcements"], writes: ["announcements"], call: () => announce(request("POST", { orgId: ORG, title: "Hi", body: "All" })) },
  { name: "edit another member's interests", roles: ["owner", "president", "vice_president", "recruitment_chair", "secretary"], seats: ["edit_interests"], writes: ["member_profiles"], call: () => interests(request("PATCH", { memberId: MEMBER, interests: ["Golf"] })) },
  // The lists for waivers, next to the roles that hold "Manage waivers".
  { name: "record a paper waiver", roles: ["owner", "president", "vice_president", "treasurer", "secretary", "risk_manager", "captain", "coach", "travel_coordinator", "safety_officer", "campus_rec_admin"], seats: ["record_waivers", "manage_waivers"],
    call: async () => (db.userId ? (await denyWaiverRecording(fakeClient(db, "user") as never, ORG)) ?? new Response("{}") : new Response("{}", { status: 401 })) },
];
describe.each(routes)("$name", (route) => checkRouteAccess(route, reset));

describe("chapter settings with a narrower permission", () => {
  const act = (as: RoleName, body: object, seats: FakeDb["seats"] = []) => {
    reset();
    db.tables.org_members = [{ id: "m1", org_id: ORG, user_id: "u1", role: as, status: "active" }];
    db.seats = seats;
    return settings(request("PATCH", { orgId: ORG, ...body }));
  };
  const code = { regenerateInviteCode: true }, limit = { settingsPatch: { reimbursement_exec_threshold: 9 } };
  it.each([
    ["owner", 200, 200], ["president", 200, 200], ["advisor", 200, 403], ["vice_president", 403, 403], ["treasurer", 403, 403], ["general_member", 403, 403],
  ] as const)("%s: invite code %i, reimbursement limit %i", async (role, a, b) => {
    expect((await act(role, code)).status).toBe(a);
    expect((await act(role, limit)).status).toBe(b);
    expect(db.writes.length).toBe(b === 200 ? 1 : 0);
  });
  it("a seat that edits settings changes neither", async () => {
    for (const body of [code, limit]) expect((await act("general_member", body, ["manage_org_settings"])).status).toBe(403);
    expect(db.writes).toEqual([]);
  });
});

it("a route names roles only where it is listed here, with the reason", () => {
  const kept: Record<string, string> = {
    "org/memberships": "Who gives and takes roles. A permission can come from a seat, and a seat must not hand out roles.",
    "events/[id]/access": "Who gives one-night access. The same reason.",
    "risk/approvals": "Which role signs an event. The names are the steps of the approval, not access.",
  };
  const files = (readdirSync("app/api", { recursive: true }) as string[]).filter((f) => f.endsWith("route.ts"));
  const naming = files.filter((f) => /\[\s*"(owner|president|vice_president|treasurer|risk_manager|captain)"\s*,/.test(readFileSync(join("app/api", f), "utf8")
    // Who is told about something isn't who may do it.
    .replace(/\.in\("role", \[[^\]]*\]\)/g, "")));
  expect(naming.map((f) => f.replace("/route.ts", "")).sort()).toEqual(Object.keys(kept).sort());
  // Lists kept in lib, for the same reasons: seats and their holders, and standards cases, which stay with five roles.
  const named = files.filter((f) => /\broles:\s*[A-Z_]+_ROLES\b/.test(readFileSync(join("app/api", f), "utf8")));
  expect(named.map((f) => f.replace("/route.ts", "")).sort()).toEqual(["members/seat-preview", "positions", "positions/holders", "standards/cases", "standards/obligations"]);
});
