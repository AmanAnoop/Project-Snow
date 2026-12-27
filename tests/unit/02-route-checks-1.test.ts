import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleName } from "@/lib/permissions";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";
import { ALL_ROLES, checkRouteAccess, ORG, OTHER_ORG, request, signInAs, type RouteAccess } from "./02-route-access";

let db: FakeDb;
vi.mock("@/lib/supabase/server", () => {
  const storage = { from: () => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: `https://files.test/${path}` } }) }) };
  /** save_document_version(), as migration 291 defines it; the real one is proved in ajay_2_document_versions.test.sql. */
  const saveVersion = (args: Record<string, unknown>) => {
    const doc = db.tables.documents.find((d) => d.id === args.p_document_id)!;
    if (db.failOn.has("rpc.save_document_version")) return { data: null, error: { code: "57014", message: "canceling statement" } };
    if (doc.version !== args.p_expected_version) return { data: null, error: { code: "PT409", message: "newer version" } };
    db.tables.document_versions = [...(db.tables.document_versions ?? []), { document_id: doc.id, version: doc.version, storage_path: doc.storage_path }];
    Object.assign(doc, { version: Number(doc.version) + 1, storage_path: args.p_storage_path });
    return { data: doc, error: null };
  };
  return {
    createClient: async () => {
      const client = fakeClient(db, "user");
      return { ...client, storage, rpc: async (fn: string, args: Record<string, unknown>) => (fn === "save_document_version" ? saveVersion(args) : client.rpc(fn, args)) };
    },
    createServiceClient: async () => ({ ...fakeClient(db, "service"), storage }),
  };
});
const sent = vi.hoisted(() => ({ notify: vi.fn(async () => ({ error: null })), text: vi.fn(async () => ({ sent: 1 })) }));
// The fake client has no paging; 02-signers-paging has.
vi.mock("@/lib/supabase/paging", () => ({ fetchAllRows: async (build: () => PromiseLike<{ data: unknown[] | null; error: unknown }>) => build() }));
vi.mock("@/lib/notifications", () => ({ createNotification: sent.notify }));
vi.mock("@/lib/task-sms", () => ({ notifyTaskAssigneesViaSms: sent.text }));

import * as documentVersion from "@/app/api/documents/[id]/version/route";
import * as folders from "@/app/api/document-folders/route";
import * as formReminders from "@/app/api/forms/remind/route";
import * as meetings from "@/app/api/governance/meetings/route";
import * as votes from "@/app/api/governance/votes/route";
import * as calendar from "@/app/api/social-calendar/route";
import * as contentPack from "@/app/api/social/content-pack/route";
import * as tasks from "@/app/api/tasks/route";

const DOC = "33333333-3333-4333-8333-333333333333";

function reset(): FakeDb {
  db = createFakeDb();
  db.tables = {
    documents: [{ id: DOC, org_id: ORG, version: 1, storage_path: "old.pdf", url: "https://files.test/old.pdf" }],
    document_folders: [{ id: "folder1", org_id: ORG, name: "Bylaws" }],
    forms: [{ id: "form1", org_id: ORG, title: "Liability waiver", is_required: true }],
    governance_votes: [{ id: "vote1", org_id: ORG, status: "open", options: ["Yes", "No"], votes: { someone: "Yes" } }],
    member_profiles: [{ id: "mp1", org_id: ORG, user_id: "u2", full_name: "Test Member", membership_status: "active" }],
    photos: [{ id: "photo1", org_id: ORG, url: "https://files.test/p.jpg", caption: "Test", status: "approved", is_instagram_ready: true }],
    social_calendar: [{ id: "post1", org_id: ORG, title: "Test post", status: "draft" }],
    tasks: [{ id: "task1", org_id: ORG, title: "Test task", status: "todo", priority: "medium", point_reward: 0 }],
  };
  sent.notify.mockClear();
  sent.text.mockClear();
  return db;
}
beforeEach(() => { reset(); });

const documentOfficers: RoleName[] = [
  "owner", "president", "vice_president", "treasurer", "secretary", "risk_manager", "philanthropy_chair", "nme_chair", "captain",
];
const eventOfficers: RoleName[] = [
  "owner", "president", "vice_president", "secretary", "social_chair", "recruitment_chair", "risk_manager",
  "philanthropy_chair", "nme_chair", "pr_chair", "captain", "co_captain", "coach",
];
const settingsOfficers: RoleName[] = ["owner", "president", "vice_president", "advisor"];

const routes: RouteAccess[] = [
  {
    name: "schedule a meeting", roles: settingsOfficers, seats: ["manage_org_settings"], writes: ["governance_meetings"],
    call: () => meetings.POST(request("POST", { orgId: ORG, title: "Chapter" })),
  },
  {
    name: "open a vote", roles: settingsOfficers, seats: ["manage_org_settings"], writes: ["governance_votes"],
    call: () => votes.POST(request("POST", { orgId: ORG, title: "New rule" })),
  },
  {
    name: "remind people about forms", roles: [...documentOfficers, "advisor"], seats: ["manage_org_settings", "manage_documents"],
    writes: ["audit_logs"],
    call: () => formReminders.POST(request("POST", { orgId: ORG })),
  },
  {
    name: "download a content pack", roles: eventOfficers, seats: ["approve_photos", "manage_events"],
    call: () => contentPack.POST(request("POST", { orgId: ORG, photoIds: ["photo1"] })),
  },
  {
    name: "add a document folder", roles: documentOfficers, seats: ["manage_documents"], writes: ["document_folders"],
    call: () => folders.POST(request("POST", { orgId: ORG, name: "Minutes" })),
  },
  {
    name: "rename a document folder", roles: documentOfficers, seats: ["manage_documents"], writes: ["document_folders"],
    call: () => folders.PATCH(request("PATCH", { id: "folder1", orgId: ORG, name: "Minutes" })),
  },
  {
    name: "delete a document folder", roles: documentOfficers, seats: ["manage_documents"], writes: ["document_folders"],
    call: () => folders.DELETE(request("DELETE", undefined, `?id=folder1&org_id=${ORG}`)),
  },
  {
    name: "plan a social post", roles: eventOfficers, seats: ["manage_events", "edit_roster"], writes: ["social_calendar"],
    call: () => calendar.POST(request("POST", { orgId: ORG, title: "Bid day" })),
  },
  {
    name: "change a social post", roles: eventOfficers, seats: ["manage_events", "edit_roster"], writes: ["social_calendar"],
    call: () => calendar.PATCH(request("PATCH", { id: "post1", orgId: ORG, status: "scheduled" })),
  },
  {
    name: "upload a new document version", roles: documentOfficers, seats: ["manage_documents"], writes: ["audit_logs"],
    call: () => documentVersion.POST(request("POST", { orgId: ORG, storagePath: `${ORG}/new.pdf`, expectedVersion: 1 }), { params: Promise.resolve({ id: DOC }) }),
  },
];
describe.each(routes)("$name", (route) => checkRouteAccess(route, reset));

describe("when the database turns a change down after the check", () => {
  beforeEach(() => signInAs(db, "president"));

  it("doesn't say a folder was deleted when it wasn't", async () => {
    db.tables.document_folders = [];
    expect((await folders.DELETE(request("DELETE", undefined, `?id=folder1&org_id=${ORG}`))).status).toBe(404);
  });

  it("reminds nobody when it can't read who has answered", async () => {
    db.failOn.add("form_responses.select");
    expect((await formReminders.POST(request("POST", { orgId: ORG }))).status).toBe(500);
    expect(sent.notify).not.toHaveBeenCalled();
  });
});

it("reminds only people who haven't answered", async () => {
  signInAs(db, "general_member");
  db.seats = ["manage_documents"];
  db.tables.member_profiles.push({ id: "mp2", org_id: ORG, user_id: "u3", full_name: "Second Member", membership_status: "active" });
  db.tables.form_responses = [{ form_id: "form1", member_id: "mp1" }];
  await formReminders.POST(request("POST", { orgId: ORG }));
  expect(sent.notify.mock.calls.map((call) => (call as unknown as [unknown, { userId: string }])[1].userId)).toEqual(["u3"]);
});

describe("saving a new document version", () => {
  const save = (expectedVersion: unknown, storagePath = `${ORG}/new.pdf`) => documentVersion.POST(
    request("POST", { orgId: ORG, storagePath, expectedVersion }), { params: Promise.resolve({ id: DOC }) });
  beforeEach(() => signInAs(db, "secretary"));

  it("moves the document on and keeps the old version", async () => {
    expect((await save(1)).status).toBe(200);
    expect(db.tables.documents[0]).toMatchObject({ version: 2, storage_path: `${ORG}/new.pdf` });
    expect(db.tables.document_versions).toEqual([{ document_id: DOC, version: 1, storage_path: "old.pdf" }]);
  });

  it("tells the second of two people who started from the same version", async () => {
    const answers = await Promise.all([save(1, `${ORG}/mine.pdf`), save(1, `${ORG}/theirs.pdf`)]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    const late = answers.find((a) => a.status === 409)!;
    expect(await late.json()).toEqual({ error: "Someone else saved a newer version. Reload to see it, then try again." });
    expect(db.tables.document_versions).toHaveLength(1);
    expect(writesTo(db, "audit_logs")).toHaveLength(1);
  });

  it("says nothing changed when it can't be saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.failOn.add("rpc.save_document_version");
    const res = await save(1);
    expect([res.status, (await res.json()).error]).toEqual([500, "The new version wasn't saved. The document is as it was. Try again."]);
    expect(writesTo(db, "audit_logs")).toEqual([]);
  });

  it("asks which version is being replaced", async () => {
    expect((await save(undefined)).status).toBe(400);
  });
});

describe("closing a vote", () => {
  const close = () => votes.POST(request("POST", { voteId: "vote1", action: "close" }));

  it("works for the same officers who can open one", async () => {
    const allowed: RoleName[] = [];
    for (const role of ALL_ROLES) {
      signInAs(reset(), role);
      if ((await close()).status < 400) allowed.push(role);
      else expect(writesTo(db, "governance_votes"), role).toEqual([]);
    }
    expect(allowed.sort()).toEqual([...settingsOfficers].sort());
  });

  it("works for a member with the seat", async () => {
    signInAs(db, "general_member");
    db.seats = ["manage_org_settings"];
    expect((await close()).status).toBe(200);
  });

  it("does not say the vote exists to a suspended officer or another chapter", async () => {
    signInAs(db, "president", "suspended");
    expect((await close()).status).toBe(404);
    signInAs(db, "president", "active", OTHER_ORG);
    expect((await close()).status).toBe(404);
    expect(writesTo(db, "governance_votes")).toEqual([]);
  });
});

describe("reading votes", () => {
  const read = () => votes.GET(request("GET", undefined, `?org_id=${ORG}`));

  it("works for every member who is not suspended", async () => {
    signInAs(db, "general_member");
    expect((await read()).status).toBe(200);
    signInAs(db, "general_member", "suspended");
    expect((await read()).status).toBe(403);
    signInAs(db, "president", "active", OTHER_ORG);
    expect((await read()).status).toBe(403);
  });
});

describe("texting people about a task", () => {
  const create = () => tasks.POST(request("POST", { orgId: ORG, title: "Set up", assigneeMemberIds: ["mp1"], notifyViaSms: true }));
  const change = (fields: object = {}) =>
    tasks.PATCH(request("PATCH", { id: "task1", status: "in_progress", notifyViaSms: true, ...fields }));

  it.each([["when it is created", create], ["when it changes", change]])("%s, needs the permission to send texts", async (_when, act) => {
    const allowed: RoleName[] = [];
    for (const role of ALL_ROLES) {
      signInAs(reset(), role);
      expect((await act()).status, role).toBeLessThan(300);
      if (sent.text.mock.calls.length) allowed.push(role);
    }
    expect(allowed.sort()).toEqual(["owner", "president", "recruitment_chair"]);
  });

  it("works through a seat, and never for a suspended officer", async () => {
    signInAs(db, "general_member");
    db.seats = ["send_mass_texts"];
    await create();
    expect(sent.text).toHaveBeenCalledTimes(1);
    signInAs(reset(), "president", "suspended");
    await create();
    expect(sent.text).not.toHaveBeenCalled();
  });

  it("checks the task's own chapter, whatever chapter the request names", async () => {
    db.tables.org_members = [
      { id: "m1", org_id: ORG, user_id: "u1", role: "general_member", status: "active" },
      { id: "m2", org_id: OTHER_ORG, user_id: "u1", role: "president", status: "active" },
    ];
    expect((await change({ org_id: OTHER_ORG })).status).toBe(200);
    expect(db.tables.tasks[0].org_id).toBe(ORG);
    expect(sent.text).not.toHaveBeenCalled();
  });
});
