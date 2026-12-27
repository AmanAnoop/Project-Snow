import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleName } from "@/lib/permissions";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";
import { ALL_ROLES, checkRouteAccess, ORG, request, signInAs, type RouteAccess } from "./02-route-access";

let db: FakeDb;
const mail = vi.hoisted(() => ({ sent: 0 }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ ...fakeClient(db, "user"), storage: { from: () => ({ upload: async (path: string) => ({ data: { path }, error: null }) }) } }),
  createServiceClient: async () => fakeClient(db, "service"),
}));
vi.mock("@/lib/email", () => ({ sendBulkEmail: async (o: { to: string[] }) => { mail.sent += o.to.length; return { sent: o.to.length, failed: 0, mode: "log" }; }, textToHtml: (t: string) => t }));

import * as contacts from "@/app/api/housing/contacts/route";
import * as campaigns from "@/app/api/alumni/campaigns/route";
import * as hours from "@/app/api/club/service-hours/route";
import { POST as photo } from "@/app/api/photos/upload/route";
import { POST as savePhoto } from "@/app/api/photos/route";
import { POST as addAlbum } from "@/app/api/photo-albums/route";
import { POST as eventPhoto } from "@/app/api/events/gallery/upload/route";

const CLUB = { type: "club" };
function reset(who_can_upload = "officers_only"): FakeDb {
  mail.sent = 0;
  db = createFakeDb();
  db.tables = {
    organizations: [{ id: ORG, settings: { photo_permissions: { who_can_upload } } }],
    housing_contacts: [{ id: "c1", org_id: ORG, name: "Plumber" }, { id: "c2", org_id: "other", name: "Theirs" }],
    alumni_profiles: [{ id: "a1", org_id: ORG, email: "a@b.test", full_name: "Dana" }],
    club_service_hours: [{ id: "h1", org_id: ORG, hours: 2, verified: false }],
  };
  return db;
}
beforeEach(() => { reset(); });

const house: RoleName[] = ["owner", "president", "vice_president", "treasurer"];
const alumni: RoleName[] = ["owner", "president", "vice_president", "philanthropy_chair", "alumni_chair"];
const roster: RoleName[] = ["owner", "president", "vice_president", "secretary", "captain", "co_captain", "coach"];
const email = { orgId: ORG, title: "Fall", subject: "Hello", body: "News", sendNow: true };
const upload = () => {
  const form = new FormData();
  form.set("org_id", ORG);
  // The smallest whole JPEG header, so whatever checks the file has something real to read.
  form.set("file", new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "a.jpg", { type: "image/jpeg" }));
  return photo(new Request("https://t.test/api/x", { method: "POST", body: form }));
};

const routes: RouteAccess[] = [
  { name: "add a house contact", roles: house, seats: ["manage_housing"], writes: ["housing_contacts"], call: () => contacts.POST(request("POST", { orgId: ORG, name: "Gas" })) },
  { name: "change a house contact", roles: house, seats: ["manage_housing"], writes: ["housing_contacts"], call: () => contacts.PATCH(request("PATCH", { orgId: ORG, id: "c1", name: "Gas" })) },
  { name: "remove a house contact", roles: house, seats: ["manage_housing"], writes: ["housing_contacts"], call: () => contacts.DELETE(request("DELETE", undefined, `?org_id=${ORG}&id=c1`)) },
  { name: "email the alumni", roles: alumni, seats: ["manage_alumni"], writes: ["alumni_campaigns"], call: () => campaigns.POST(request("POST", email)) },
];
describe.each(routes)("$name", (route) => checkRouteAccess(route, reset));

describe("verify club service hours", () => checkRouteAccess(
  { name: "verify", roles: roster, seats: ["edit_roster"], writes: ["club_service_hours"], call: () => hours.PATCH(request("PATCH", { orgId: ORG, id: "h1", verified: true })) }, reset, CLUB));

describe("what the routes do", () => {
  it("nobody without the permission makes an email go out", async () => {
    signInAs(db, "general_member");
    expect((await campaigns.POST(request("POST", email))).status).toBe(403);
    expect(mail.sent).toBe(0);
  });

  it("a house contact of another chapter can't be changed or removed from this one", async () => {
    signInAs(db, "president");
    await contacts.PATCH(request("PATCH", { orgId: ORG, id: "c2", name: "Mine" }));
    await contacts.DELETE(request("DELETE", undefined, `?org_id=${ORG}&id=c2`));
    expect(db.tables.housing_contacts.find((c) => c.id === "c2")).toMatchObject({ name: "Theirs" });
  });

  it.each([["general_member", [], false], ["general_member", ["edit_roster"], true], ["secretary", [], true]] as const)("hours logged by a %s with seats %j are verified: %s", async (role, seats, verified) => {
    signInAs(db, role, "active", ORG, CLUB);
    db.seats = [...seats];
    expect((await hours.POST(request("POST", { orgId: ORG, hours: 2, organizationServed: "Food bank" }))).status).toBeLessThan(400);
    expect(writesTo(db, "club_service_hours")[0].values).toMatchObject({ verified });
  });
});

describe("when the chapter's photo rules aren't known", () => {
  const form = () => {
    const f = new FormData();
    f.set("org_id", ORG);
    f.set("event_id", "e1");
    f.set("file", new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "a.jpg", { type: "image/jpeg" }));
    return new Request("https://t.test/api/x", { method: "POST", body: f });
  };
  const paths: Array<[string, () => Promise<Response>]> = [
    ["uploading a photo", upload],
    ["uploading to an event", () => eventPhoto(form())],
    ["saving a photo", () => savePhoto(request("POST", { orgId: ORG, storagePath: `${ORG}/u1/a.jpg` }))],
    ["adding an album", () => addAlbum(request("POST", { orgId: ORG, title: "Fall" }))],
  ];
  const unknown: Array<[string, () => void]> = [
    ["the read fails", () => { db.failOn.add("organizations.select"); }],
    ["the chapter isn't found", () => { db.tables.organizations = []; }],
    ["the saved rule is one we don't know", () => { db.tables.organizations = [{ id: ORG, settings: { photo_permissions: { who_can_upload: "alumni_only" } } }]; }],
    ["the saved rule is empty", () => { db.tables.organizations = [{ id: ORG, settings: { photo_permissions: { who_can_upload: null } } }]; }],
  ];
  it.each(paths.flatMap(([what, call]) => unknown.map(([why, set]) => [what, why, call, set] as const)))("%s asks to try again when %s", async (_what, _why, call, set) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    signInAs(reset("all_members"), "president");
    set();
    expect((await call()).status).toBe(503);
    expect(db.writes).toEqual([]);
  });
  it.each(paths)("%s works for a member when the chapter never set any", async (_what, call) => {
    signInAs(db, "general_member");
    db.tables.organizations = [{ id: ORG, settings: {} }];
    // Past the rules, a file this small may still be turned away.
    expect([403, 503]).not.toContain((await call()).status);
  });
});

describe("who can upload photos", () => {
  const officers: RoleName[] = ["owner", "president", "vice_president", "secretary", "social_chair", "recruitment_chair", "risk_manager", "philanthropy_chair", "nme_chair", "pr_chair", "advisor", "captain", "co_captain", "coach"];
  const allowed = async (setting: string) => {
    const list: string[] = [];
    for (const role of ALL_ROLES) {
      signInAs(reset(setting), role);
      // Past the access check, a file this small may still be turned away.
      if ((await upload()).status !== 403) list.push(role);
    }
    return list.sort();
  };
  it("follows the chapter's setting, for the same roles as before", async () => {
    expect(await allowed("officers_only")).toEqual([...officers].sort());
    expect(await allowed("pr_team")).toEqual(officers.filter((r) => r !== "advisor").sort());
    expect(await allowed("all_members")).toEqual([...ALL_ROLES].sort());
  });
  it("counts a seat, and refuses everyone else", async () => {
    signInAs(reset("pr_team"), "general_member");
    expect((await upload()).status).toBe(403);
    db.seats = ["approve_photos"];
    expect((await upload()).status).not.toBe(403);
  });
  it.each(["suspended", "removed"])("refuses a %s president, whatever the setting", async (status) => {
    signInAs(reset("all_members"), "president", status);
    expect((await upload()).status).toBe(403);
  });
  it("asks to try again when access can't be checked", async () => {
    signInAs(db, "president");
    db.failOn.add("rpc.has_permission");
    expect((await upload()).status).toBe(503);
  });
});

it("no route asks the old role map who may act", () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : f.name.endsWith(".ts") ? [join(dir, f.name)] : []));
  const usesMap = /import \{[^}]*\b(can|getRolePermissions)\b[^}]*\} from "@\/lib\/permissions"/;
  expect(files("app/api").filter((f) => usesMap.test(readFileSync(f, "utf8")))).toEqual([]);
  expect(readFileSync("lib/api-org-role.ts", "utf8")).not.toMatch(usesMap);
});
