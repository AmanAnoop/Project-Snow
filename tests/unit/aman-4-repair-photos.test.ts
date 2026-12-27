import { beforeEach, describe, expect, it, vi } from "vitest";
import { can, type Permission, type RoleName } from "@/lib/permissions";
import { repairPhotoPath } from "@/lib/housing-charges";

type Row = Record<string, unknown>;
const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";
const REQ = "33333333-3333-4333-8333-333333333333";
const FILE_ID = "44444444-4444-4444-8444-444444444444";
const PATH = `${ORG}/maintenance/${FILE_ID}.jpg`;

let tables: Record<string, Row[]>;
let signedIn: string | null;
let uploads: Array<{ bucket: string; path: string }>;
let signed: string[];

/** A stand-in client: members see their own repair requests, officers see all (as the database's rules do). */
function fakeSupabase() {
  const me = () => (tables.org_members ?? []).find((m) => m.user_id === signedIn);
  return {
    auth: { getUser: async () => ({ data: { user: signedIn ? { id: signedIn } : null } }) },
    rpc: async (_fn: string, args: { p_org_id: string; p_permission: Permission }) => {
      const m = me();
      return { data: Boolean(m && m.org_id === args.p_org_id && m.status === "active" && can(m.role as RoleName, args.p_permission)), error: null };
    },
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string) => { uploads.push({ bucket, path }); return { data: { path }, error: null }; },
        createSignedUrl: async (path: string) => { signed.push(path); return { data: { signedUrl: `https://files.test/${path}?token=t` }, error: null }; },
      }),
    },
    from(table: string) {
      const tests: Array<(r: Row) => boolean> = [];
      let insert: Row | null = null;
      const visible = (r: Row) => {
        if (table !== "maintenance_requests") return true;
        const m = me();
        if (!m || m.org_id !== r.org_id || m.status === "removed") return false;
        return ["vice_president", "treasurer", "president", "owner"].includes(String(m.role)) || r.submitted_by === signedIn;
      };
      const run = () => {
        if (insert) { const row = { id: "new", ...insert }; (tables[table] ??= []).push(row); return { data: [row], error: null }; }
        return { data: (tables[table] ?? []).filter((r) => visible(r) && tests.every((t) => t(r))), error: null };
      };
      const q = {
        select: () => q,
        insert: (v: Row) => { insert = v; return q; },
        eq: (c: string, v: unknown) => { tests.push((r) => r[c] === v); return q; },
        not: () => q,
        maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
        single: async () => ({ data: run().data[0] ?? null, error: null }),
        then: (resolve: (x: unknown) => unknown) => Promise.resolve(run()).then(resolve),
      };
      return q;
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => fakeSupabase(),
  createServiceClient: async () => fakeSupabase(),
}));
vi.mock("@/lib/notifications", () => ({ createNotification: async () => {}, resolveNotifyRecipients: async () => [] }));

import { GET as openPhoto, POST as uploadPhoto } from "@/app/api/housing/maintenance/photo/route";
import { POST as fileRequest } from "@/app/api/housing/maintenance/route";

const ctx = { params: Promise.resolve({}) } as never;
const member = (userId: string, role: string, status = "active", org = ORG) =>
  ({ org_id: org, user_id: userId, role, status, organizations: { settings: {} } });
const upload = (file: Blob, org = ORG) => {
  const form = new FormData();
  form.set("org_id", org);
  form.set("file", file);
  return uploadPhoto(new Request("https://t.test/api/housing/maintenance/photo", { method: "POST", body: form }), ctx);
};
const open = () => openPhoto(new Request(`https://t.test/api/housing/maintenance/photo?org_id=${ORG}&id=${REQ}`), ctx);
const jpeg = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" });

beforeEach(() => {
  uploads = [];
  signed = [];
  signedIn = "u-alex";
  tables = {
    org_members: [
      member("u-alex", "general_member"),
      member("u-blake", "general_member"),
      member("u-vp", "vice_president"),
      member("u-sus", "vice_president", "suspended"),
      member("u-other", "owner", "active", OTHER),
    ],
    maintenance_requests: [{ id: REQ, org_id: ORG, submitted_by: "u-alex", photo_url: null }],
    maintenance_photos: [{ request_id: REQ, org_id: ORG, path: PATH }],
  };
});

describe("repair photo paths", () => {
  it("accepts only this chapter's maintenance folder", () => {
    expect(repairPhotoPath(ORG, PATH)).toBe(PATH);
    expect(repairPhotoPath(OTHER, PATH)).toBeNull();
    expect(repairPhotoPath(ORG, `${ORG}/albums/${FILE_ID}.jpg`)).toBeNull();
    expect(repairPhotoPath(ORG, `${ORG}/maintenance/../x.jpg`)).toBeNull();
    expect(repairPhotoPath(ORG, `${ORG}/maintenance/${FILE_ID}.gif`)).toBeNull();
  });

});

describe("uploading a repair photo", () => {
  it("a member uploads to the chapter's private maintenance folder", async () => {
    const res = await upload(jpeg());
    expect(res.status).toBe(201);
    const { photoPath } = await res.json();
    expect(photoPath).toMatch(new RegExp(`^${ORG}/maintenance/[0-9a-f-]{36}\\.jpg$`));
    expect(uploads).toEqual([{ bucket: "photos", path: photoPath }]);
  });

  it("refuses other file types, empty files and big files", async () => {
    expect((await upload(new Blob(["x"], { type: "image/gif" }))).status).toBe(400);
    expect((await upload(new Blob([], { type: "image/jpeg" }))).status).toBe(400);
    expect((await upload(new Blob([new Uint8Array(10 * 1024 * 1024 + 1)], { type: "image/jpeg" }))).status).toBe(400);
    expect(uploads).toEqual([]);
  });

  it.each([
    ["a suspended member", "u-sus", 403],
    ["someone from another chapter", "u-other", 403],
    ["a signed-out person", null, 401],
  ] as const)("%s can't upload", async (_who, user, code) => {
    signedIn = user;
    expect((await upload(jpeg())).status).toBe(code);
    expect(uploads).toEqual([]);
  });
});

describe("filing a request with the photo", () => {
  const file = (body: Row) =>
    fileRequest(new Request("https://t.test/api/housing/maintenance", {
      method: "POST",
      body: JSON.stringify({ orgId: ORG, description: "Leak under the sink", ...body }),
    }), ctx);

  it("keeps the uploaded photo's path beside the request, never a link", async () => {
    tables.maintenance_requests = [];
    tables.maintenance_photos = [];
    const res = await file({ photoPath: PATH });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ photoAttached: true });
    expect(tables.maintenance_requests[0]).toMatchObject({ photo_url: null, submitted_by: "u-alex" });
    expect(tables.maintenance_photos).toEqual([{ id: "new", request_id: "new", org_id: ORG, path: PATH }]);
  });

  it("refuses a path from another chapter or folder, and a photo with a link", async () => {
    tables.maintenance_requests = [];
    expect((await file({ photoPath: `${OTHER}/maintenance/${FILE_ID}.jpg` })).status).toBe(400);
    expect((await file({ photoPath: `${ORG}/albums/${FILE_ID}.jpg` })).status).toBe(400);
    expect((await file({ photoPath: PATH, photoUrl: "https://example.com/a.jpg" })).status).toBe(400);
    expect(tables.maintenance_requests).toEqual([]);
  });

  it("still takes a pasted link", async () => {
    tables.maintenance_requests = [];
    expect((await file({ photoUrl: "https://example.com/a.jpg" })).status).toBe(201);
    expect(tables.maintenance_requests[0]).toMatchObject({ photo_url: "https://example.com/a.jpg" });
  });
});

describe("opening a repair photo", () => {
  it("the person who filed it gets a short link", async () => {
    const res = await open();
    expect(res.status).toBe(200);
    expect((await res.json()).url).toBe(`https://files.test/${PATH}?token=t`);
    expect(signed).toEqual([PATH]);
  });

  it("an officer who handles repairs gets a link", async () => {
    signedIn = "u-vp";
    expect((await open()).status).toBe(200);
  });

  it.each([
    ["another plain member", "u-blake", 404],
    ["a suspended officer", "u-sus", 403],
    ["someone from another chapter", "u-other", 403],
    ["a signed-out person", null, 401],
  ] as const)("%s gets no link", async (_who, user, code) => {
    signedIn = user;
    expect((await open()).status).toBe(code);
    expect(signed).toEqual([]);
  });

  it("an older pasted link is passed back as it was", async () => {
    tables.maintenance_requests[0].photo_url = "https://example.com/leak.jpg";
    tables.maintenance_photos = [];
    expect((await (await open()).json()).url).toBe("https://example.com/leak.jpg");
    expect(signed).toEqual([]);
  });
});
