import { beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";
import { ALL_ROLES, checkRouteAccess, ORG, request, signInAs, type RouteAccess } from "./02-route-access";

let db: FakeDb;
const files = vi.hoisted(() => ({ signed: [] as Array<[string, number]>, uploaded: [] as string[], refuse: new Set<string>() }));
vi.mock("@/lib/supabase/server", () => {
  const withFiles = (client: "user" | "service") => ({
    ...fakeClient(db, client),
    rpc: async (fn: string, args: Record<string, unknown>) => (fn === "save_document_version"
      ? (saved.push(args), { data: { id: args.p_document_id, version: 2 }, error: null })
      : fakeClient(db, client).rpc(fn, args)),
    storage: {
      from: () => ({
        // The storage rules have their own database test. A refused file has no link.
        createSignedUrl: async (path: string, seconds: number) => {
          if (files.refuse.has(path)) return { data: null, error: { message: "Object not found" } };
          files.signed.push([path, seconds]);
          return { data: { signedUrl: `https://files.test/sign/${encodeURI(path)}?token=t` }, error: null };
        },
        upload: async (path: string) => { files.uploaded.push(path); return { data: { path }, error: null }; },
      }),
    },
  });
  return { createClient: async () => withFiles("user"), createServiceClient: async () => withFiles("service") };
});
vi.mock("@/lib/activity", () => ({ logActivity: async () => {} }));
const saved: Array<Record<string, unknown>> = [];

import * as documents from "@/app/api/documents/route";
import { GET as documentLink } from "@/app/api/documents/signed-url/route";
import { POST as newVersion } from "@/app/api/documents/[id]/version/route";
import * as assets from "@/app/api/social-assets/route";
import { GET as assetFile } from "@/app/api/social-assets/file/route";
import { POST as assetUpload } from "@/app/api/social-assets/upload/route";
import * as tasks from "@/app/api/tasks/route";
import { GET as taskFile } from "@/app/api/tasks/file/route";

const OTHER = "99999999-9999-4999-8999-999999999999";
const [DOC, OLD, OUTSIDE, ASSET, OLD_ASSET, TASK] = [1, 2, 3, 4, 5, 6].map((n) => `22222222-2222-4222-8222-22222222222${n}`);
/** The kind of address older rows hold. It never opens, because the bucket is private. */
const publicAddress = (path: string) => `https://x.supabase.co/storage/v1/object/public/documents/${encodeURI(path)}`;
const q = (more: Record<string, string>) => `?${new URLSearchParams({ org_id: ORG, ...more })}`;
const get = (handler: (r: Request) => Promise<Response>, more: Record<string, string> = {}) => handler(request("GET", undefined, q(more)));

function reset(): FakeDb {
  Object.assign(files, { signed: [], uploaded: [] });
  files.refuse.clear();
  saved.length = 0;
  db = createFakeDb();
  db.tables = {
    documents: [
      { id: DOC, org_id: ORG, title: "Bylaws", storage_path: `${ORG}/bylaws.pdf`, url: `storage:documents/${ORG}/bylaws.pdf`, version: 1 },
      { id: OLD, org_id: ORG, title: "Old", storage_path: `${ORG}/old file.pdf`, url: publicAddress(`${ORG}/old file.pdf`), version: 2 },
      { id: OUTSIDE, org_id: ORG, title: "Handbook", storage_path: "https://national.test/handbook", url: "https://national.test/handbook", version: 1 },
    ],
    social_assets: [
      { id: ASSET, org_id: ORG, title: "Logo", file_url: `${ORG}/u9/logo.png` },
      { id: OLD_ASSET, org_id: ORG, title: "Banner", file_url: publicAddress(`${ORG}/u9/my banner.png`) },
    ],
    tasks: [{ id: TASK, org_id: ORG, title: "Flyers", status: "todo", attachment_urls: [publicAddress(`${ORG}/tasks/t/a b.pdf`), `${ORG}/tasks/t/new.pdf`] }],
  };
  return db;
}
beforeEach(() => { reset(); vi.spyOn(console, "error").mockImplementation(() => {}); });

const social = ALL_ROLES.filter((role) => !["general_member", "alumni", "parent", "player", "tryout_coordinator", "university_admin", "campus_rec_admin"].includes(role));
const upload = () => {
  const form = new FormData();
  form.set("org_id", ORG);
  form.set("file", new File(["x"], "logo.png", { type: "image/png" }));
  return new Request("https://t.test/api", { method: "POST", body: form });
};
const routes: RouteAccess[] = [
  { name: "add a brand file", roles: social, seats: ["manage_social"], writes: ["social_assets"], call: () => assets.POST(request("POST", { orgId: ORG, title: "Logo", fileUrl: `${ORG}/u1/a.png` })) },
  { name: "upload a brand file", roles: social, seats: ["manage_social"], call: () => assetUpload(upload()) },
  { name: "remove a brand file", roles: social, seats: ["manage_social"], writes: ["social_assets"], call: () => assets.DELETE(request("DELETE", undefined, q({ id: ASSET }))) },
];
describe.each(routes)("$name", (route) => checkRouteAccess(route, reset));

describe("a stored file opens through a short link", () => {
  beforeEach(() => { signInAs(db, "president"); });

  it.each([[DOC, `${ORG}/bylaws.pdf`], [OLD, `${ORG}/old file.pdf`]])("document %s", async (id, path) => {
    const res = await get(documentLink, { document_id: id });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ url: `https://files.test/sign/${encodeURI(path)}?token=t`, expiresIn: 600 });
    expect(files.signed).toEqual([[path, 600]]);
  });

  // Rows from before paths were saved hold the address in either column.
  it.each([
    ["a full address as the path", { storage_path: publicAddress(`${ORG}/old file.pdf`), url: "" }],
    ["only an address", { storage_path: "", url: publicAddress(`${ORG}/old file.pdf`).replace("/public/", "/sign/") + "?token=old" }],
    ["a storage reference", { storage_path: `storage:documents/${ORG}/old file.pdf`, url: "" }],
  ])("a private document saved as %s, for its authorized reader", async (_how, columns) => {
    Object.assign(db.tables.documents[1], columns, { is_private: true });
    const res = await get(documentLink, { document_id: OLD });
    expect(res.status).toBe(200);
    expect(files.signed).toEqual([[`${ORG}/old file.pdf`, 600]]);
  });

  it("a private link to a page somewhere else, for its authorized reader only", async () => {
    Object.assign(db.tables.documents[2], { is_private: true });
    expect((await (await get(documents.GET)).json())[2].url).toBeNull();
    const res = await get(documentLink, { document_id: OUTSIDE });
    expect(await res.json()).toMatchObject({ url: "https://national.test/handbook", title: "Handbook" });
    db.hidden = ["documents"];
    expect((await get(documentLink, { document_id: OUTSIDE })).status).toBe(404);
    expect(files.signed).toEqual([]);
  });

  it("but never another chapter's file, or an address that isn't https", async () => {
    for (const bad of [publicAddress(`${OTHER}/x.pdf`), "http://national.test/handbook", "javascript:alert(1)"]) {
      Object.assign(db.tables.documents[2], { storage_path: bad, url: bad });
      expect((await get(documentLink, { document_id: OUTSIDE })).status, bad).toBe(404);
    }
    expect(files.signed).toEqual([]);
  });

  it.each([[ASSET, `${ORG}/u9/logo.png`], [OLD_ASSET, `${ORG}/u9/my banner.png`]])("brand file %s, for any member", async (id, path) => {
    signInAs(reset(), "general_member");
    const res = await get(assetFile, { id });
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`https://files.test/sign/${encodeURI(path)}?token=t`);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(files.signed).toEqual([[path, 600]]);
  });

  it("a task's file, however it was saved and however it is asked for", async () => {
    for (const file of [`${ORG}/tasks/t/a b.pdf`, publicAddress(`${ORG}/tasks/t/a b.pdf`), `${ORG}/tasks/t/new.pdf`]) {
      expect((await get(taskFile, { task_id: TASK, file })).status, file).toBe(307);
    }
    expect(files.signed.map(([path]) => path)).toEqual([`${ORG}/tasks/t/a b.pdf`, `${ORG}/tasks/t/a b.pdf`, `${ORG}/tasks/t/new.pdf`]);
  });
});

describe("an older version", () => {
  const [V1, V2, V3, THEIRS] = [1, 2, 3, 4].map((n) => `33333333-3333-4333-8333-33333333333${n}`);
  beforeEach(() => {
    db.tables.document_versions = [
      { id: V1, document_id: DOC, version: 1, storage_path: `${ORG}/v1.pdf`, url: publicAddress(`${ORG}/v1.pdf`) },
      { id: V2, document_id: DOC, version: 2, storage_path: "", url: publicAddress(`${ORG}/version 2.pdf`) },
      { id: V3, document_id: DOC, version: 3, storage_path: `${OTHER}/v3.pdf`, url: "" },
      { id: THEIRS, document_id: OLD, version: 1, storage_path: `${ORG}/old1.pdf`, url: "" },
    ];
    signInAs(db, "general_member");
    db.seats = ["view_documents"];
  });
  const open = (version_id: string) => get(documentLink, { document_id: DOC, version_id });

  it("opens for whoever reads the document, also when only its address was saved", async () => {
    expect((await (await open(V1)).json()).url).toBe(`https://files.test/sign/${ORG}/v1.pdf?token=t`);
    expect((await open(V2)).status).toBe(200);
    expect(files.signed).toEqual([[`${ORG}/v1.pdf`, 600], [`${ORG}/version 2.pdf`, 600]]);
  });

  it("is refused when it belongs to another document or chapter, or the document can't be read", async () => {
    expect((await open(THEIRS)).status).toBe(404);
    expect((await open(V3)).status).toBe(404);
    db.hidden = ["documents"];
    expect((await open(V1)).status).toBe(404);
    db.hidden = [];
    db.seats = [];
    signInAs(db, "parent");
    expect((await open(V1)).status).toBe(403);
    expect(files.signed).toEqual([]);
  });
});

describe("nobody else gets a link", () => {
  const calls: Array<[string, () => Promise<Response>]> = [
    ["a document", () => get(documentLink, { document_id: DOC })],
    ["a brand file", () => get(assetFile, { id: ASSET })],
    ["a task's file", () => get(taskFile, { task_id: TASK, file: `${ORG}/tasks/t/new.pdf` })],
  ];
  it.each(calls)("%s: another chapter, a suspended officer, someone signed out", async (_what, call) => {
    db.tables.org_members = [{ id: "m", org_id: ORG, user_id: "u1", role: "president", status: "suspended" }];
    expect((await call()).status).toBeGreaterThanOrEqual(401);
    db.tables.org_members = [{ id: "m", org_id: OTHER, user_id: "u1", role: "president", status: "active" }];
    expect((await call()).status).toBeGreaterThanOrEqual(401);
    db.userId = null;
    expect((await call()).status).toBe(401);
    expect(files.signed).toEqual([]);
  });

  it("a file the storage rules refuse, or that the record doesn't hold", async () => {
    signInAs(db, "general_member");
    db.hidden = ["documents"];
    expect((await get(documentLink, { document_id: DOC })).status).not.toBe(200);
    files.refuse.add(`${ORG}/u9/logo.png`);
    expect((await get(assetFile, { id: ASSET })).status).toBe(502);
    expect((await get(taskFile, { task_id: TASK, file: `${ORG}/bylaws.pdf` })).status).toBe(404);
    expect(files.signed).toEqual([]);
  });
});

describe("what is saved is a path, never a link", () => {
  beforeEach(() => { signInAs(db, "president"); });

  it("a brand file, also from a page that still sends the full address", async () => {
    expect(await (await assetUpload(upload())).json()).toMatchObject({ fileUrl: files.uploaded[0] });
    for (const fileUrl of [`${ORG}/u1/a b.png`, publicAddress(`${ORG}/u1/a b.png`)]) {
      const res = await assets.POST(request("POST", { orgId: ORG, title: "Logo", fileUrl }));
      expect(res.status).toBe(201);
      expect((await res.json()).file_url).toMatch(/^\/api\/social-assets\/file\?/);
    }
    expect(writesTo(db, "social_assets").map((w) => (w.values as { file_url: string }).file_url)).toEqual([`${ORG}/u1/a b.png`, `${ORG}/u1/a b.png`]);
  });

  it("a new document version", async () => {
    const save = (storagePath: string) => newVersion(request("POST", { orgId: ORG, storagePath, expectedVersion: 1 }), { params: Promise.resolve({ id: DOC }) });
    expect((await save(`${ORG}/v2.pdf`)).status).toBe(200);
    expect(saved[0]).toMatchObject({ p_storage_path: `${ORG}/v2.pdf`, p_url: `storage:documents/${ORG}/v2.pdf` });
    expect((await save(`${OTHER}/v2.pdf`)).status).toBe(400);
    expect(saved).toHaveLength(1);
  });

  it("a document, or a link to a page somewhere else", async () => {
    const save = (extra: object) => documents.POST(request("POST", { orgId: ORG, title: "New", ...extra }));
    expect((await save({ storagePath: `${ORG}/n.pdf` })).status).toBe(201);
    expect((await save({ url: "https://national.test/forms" })).status).toBe(201);
    for (const bad of [{ storagePath: `${OTHER}/n.pdf` }, { storagePath: `${ORG}/../${OTHER}/n.pdf` }, { url: "javascript:alert(1)" }]) expect((await save(bad)).status).toBe(400);
    expect(writesTo(db, "documents").map((w) => (w.values as { url: string }).url)).toEqual([`storage:documents/${ORG}/n.pdf`, "https://national.test/forms"]);
  });

  it("a task's files, and older ones become paths", async () => {
    const save = (attachment_urls: unknown) => tasks.PATCH(request("PATCH", { id: TASK, attachment_urls }));
    expect((await save([publicAddress(`${ORG}/tasks/t/a b.pdf`), `${ORG}/tasks/t/new.pdf`, `${ORG}/tasks/t/new.pdf`])).status).toBe(200);
    expect(db.tables.tasks[0].attachment_urls).toEqual([`${ORG}/tasks/t/a b.pdf`, `${ORG}/tasks/t/new.pdf`]);
    for (const bad of [[`${OTHER}/x.pdf`], ["https://evil.test/x.pdf"], "x", [null]]) expect((await save(bad)).status).toBe(400);
  });
});

it("lists never carry a stored file's address", async () => {
  signInAs(db, "general_member");
  const docs = await (await get(documents.GET)).json();
  expect(docs.map((d: { url: string | null }) => d.url)).toEqual([null, null, "https://national.test/handbook"]);
  const list = await (await get(assets.GET)).json();
  expect(list.map((a: { file_url: string }) => a.file_url)).toEqual([ASSET, OLD_ASSET].map((id) => `/api/social-assets/file?org_id=${ORG}&id=${id}`));
});

it("only the public avatars bucket is ever asked for a public address", () => {
  const found: string[] = [];
  const look = (folder: string) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) look(path);
      else if (/\.tsx?$/.test(name)) readFileSync(path, "utf8").split("\n").forEach((line) => { if (/\.getPublicUrl\(/.test(line) && !line.includes('from("avatars")')) found.push(`${path.replace(process.cwd() + "/", "")}`); });
    }
  };
  for (const folder of ["app", "components", "lib", "hooks"]) look(join(process.cwd(), folder));
  expect(found).toEqual([]);
});
