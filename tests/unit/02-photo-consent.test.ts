// @vitest-environment node
import JSZip from "jszip";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { ORG, signInAs } from "./02-route-access";

/** Photos nobody may post stay out of downloads, packs and pickers. Who may tag and choose is proved in talan_2_photo_consent.test.sql. */
let db: FakeDb;
let answers: Record<string, { data?: unknown; error?: unknown }>;
let asked: Array<{ fn: string; args: unknown }>;
let signed: string[];
/** What the database answers when a photo is changed. */
let refusal: { code: string; message: string } | null;
vi.mock("server-only", () => ({}));
vi.mock("@/lib/notifications", () => ({ createNotification: async () => {} }));
const client = (kind: "user" | "service") => {
  const base = fakeClient(db, kind);
  return {
    ...base,
    from: (table: string) => {
      const query = base.from(table);
      if (table === "photos" && refusal) {
        const refused = { eq: () => refused, select: () => refused, single: async () => ({ data: null, error: refusal }) };
        return { ...query, update: () => refused };
      }
      return query;
    },
    rpc: async (fn: string, args: Record<string, string>) => {
      if (!(fn in answers)) return base.rpc(fn, args);
      asked.push({ fn, args });
      return { data: null, error: null, ...answers[fn] };
    },
    storage: { from: () => ({
      createSignedUrl: async (path: string) => { signed.push(path); return { data: { signedUrl: `https://files.test/${path}` }, error: null }; },
      download: async (path: string) => { signed.push(path); return { data: Buffer.from(path), error: null }; },
    }) },
  };
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client("user"), createServiceClient: async () => client("service") }));

const photos = await import("@/app/api/photos/route");
const { GET: download } = await import("@/app/api/photos/[id]/download/route");
const { GET: signedUrl } = await import("@/app/api/photos/signed-url/route");
const { POST: contentPack } = await import("@/app/api/social/content-pack/route");
const people = await import("@/app/api/photos/people/route");
const choices = await import("@/app/api/photos/do-not-post/route");

const id = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`;
const STATUSES = ["approved", "do_not_post", "pending", "chapter_only", "flagged", "removed"];
const send = (method: string, body?: object, query = "") => new Request(`https://t.test/api/x${query}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });

beforeEach(() => {
  db = createFakeDb();
  answers = {}; asked = []; signed = []; refusal = null;
  signInAs(db, "pr_chair");
  db.tables.photos = STATUSES.map((status, i) => ({ id: id(i), org_id: ORG, album_id: "a1", storage_path: `${ORG}/${status}.jpg`, url: "x", caption: status, status, do_not_post: false, is_instagram_ready: true, created_at: "2026-12-01", uploaded_by: "u2" }));
});

describe("a content pack", () => {
  const pack = (n: number[]) => contentPack(send("POST", { orgId: ORG, photoIds: n.map(id), caption: "Hi" }));
  it("holds only approved photos, and says how many were left out", async () => {
    const res = await pack([0, 1, 2, 3, 4, 5]);
    expect(res.status).toBe(200);
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    expect(Object.keys(zip.files).filter((f) => f.endsWith(".jpg"))).toEqual([`photos/01-${id(0).slice(0, 8)}.jpg`]);
    const readme = await zip.file("README.txt")!.async("string");
    expect(readme).toContain("PHOTOS (1)");
    expect(readme).toContain("5 photos were left out because they aren't approved for posting.");
    expect(JSON.parse(await zip.file("post-order.json")!.async("string")).carousel.map((c: { photoId: string }) => c.photoId)).toEqual([id(0)]);
    expect(signed.every((path) => path.endsWith("/approved.jpg"))).toBe(true);
    expect(res.headers.get("X-Photos-Left-Out")).toBe("5");
  });
  it("leaves out an approved photo an officer marked do not post", async () => {
    db.tables.photos[0].do_not_post = true;
    const res = await pack([0]);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "None of these photos are approved for posting." });
  });
});

describe("a photo marked do not post", () => {
  it("can't be downloaded, by officers either", async () => {
    const get = (n: number) => download(send("GET"), { params: Promise.resolve({ id: id(n) }) });
    expect((await get(0)).status).toBe(200);
    signed = [];
    for (const n of [1, 5]) expect((await get(n)).status).toBe(404);
    db.tables.photos[0].do_not_post = true;
    expect((await get(0)).status).toBe(404);
    expect(signed).toEqual([]);
  });
  it.each(STATUSES)("%s: once a person in it has asked, it can't be downloaded, packed or opened by a member", async (status) => {
    const n = STATUSES.indexOf(status);
    const get = () => download(send("GET"), { params: Promise.resolve({ id: id(n) }) });
    const before = (await get()).status;
    expect(before).toBe(["do_not_post", "removed"].includes(status) ? 404 : 200);
    db.tables.photos[n].held_for_person = true;
    signed = [];
    expect((await get()).status).toBe(404);
    expect((await contentPack(send("POST", { orgId: ORG, photoIds: [id(n)] }))).status).toBe(409);
    signInAs(db, "general_member");
    expect((await signedUrl(send("GET", undefined, `?org_id=${ORG}&photo_id=${id(n)}`))).status).toBe(404);
    expect(signed).toEqual([]);
  });
  it("opens only for the people who review photos", async () => {
    const get = () => signedUrl(send("GET", undefined, `?org_id=${ORG}&photo_id=${id(1)}`));
    expect((await get()).status).toBe(200);
    signInAs(db, "general_member");
    expect((await get()).status).toBe(404);
  });
  it("isn't offered when choosing photos for a post", async () => {
    const rows = await (await photos.GET(send("GET", undefined, `?org_id=${ORG}`))).json();
    expect(rows.map((p: { status: string }) => p.status)).toEqual(["approved", "pending", "chapter_only"]);
  });
  it("says why it can't be approved", async () => {
    refusal = { code: "P0001", message: "Someone in this photo asked not to be posted, so it can't be approved." };
    const res = await photos.PATCH(send("PATCH", { photoId: id(1), status: "approved" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: refusal.message });
  });
  it("is no longer marked once an officer approves it", async () => {
    db.tables.photos[1].do_not_post = true;
    await photos.PATCH(send("PATCH", { photoId: id(1), status: "approved" }));
    expect(db.tables.photos[1]).toMatchObject({ status: "approved", do_not_post: false });
  });
});

describe("who is in a photo", () => {
  const body = { photoId: id(0), memberId: id(50), inPhoto: true };
  it("is saved through the database's own check", async () => {
    answers.set_photo_person = { data: "do_not_post" };
    const res = await people.PUT(send("PUT", body));
    expect(asked).toEqual([{ fn: "set_photo_person", args: { p_photo_id: id(0), p_member_id: id(50), p_in_photo: true } }]);
    expect(await res.json()).toEqual({ status: "do_not_post" });
  });
  it("answers plainly when it isn't allowed", async () => {
    answers.set_photo_person = { error: { code: "42501", message: "raw" } };
    const res = await people.PUT(send("PUT", body));
    expect(res.status).toBe(403);
    expect(JSON.stringify(await res.json())).not.toContain("raw");
  });
  it("lists the names, by name", async () => {
    db.tables.photo_people = [{ photo_id: id(0), member_id: "b", member_profiles: { full_name: "Bo" } }, { photo_id: id(0), member_id: "a", member_profiles: { full_name: "Al" } }, { photo_id: id(1), member_id: "c", member_profiles: { full_name: "Cy" } }];
    expect(await (await people.GET(send("GET", undefined, `?photo_id=${id(0)}`))).json()).toEqual([{ memberId: "a", name: "Al" }, { memberId: "b", name: "Bo" }]);
  });
});

describe("a person's choice", () => {
  it("is saved for themselves when nobody else is named", async () => {
    answers.set_photo_choice = { data: 3 };
    db.tables.member_profiles = [{ id: id(60), org_id: ORG, user_id: "u1" }];
    const res = await choices.POST(send("POST", { orgId: ORG, doNotPost: true }));
    expect(asked).toEqual([{ fn: "set_photo_choice", args: { p_org_id: ORG, p_member_id: id(60), p_do_not_post: true } }]);
    expect(await res.json()).toEqual({ doNotPost: true, photosHeldBack: 3 });
  });
  it("says so when they have no profile in the chapter", async () => {
    answers.set_photo_choice = { data: 0 };
    expect((await choices.POST(send("POST", { orgId: ORG, doNotPost: true }))).status).toBe(404);
    expect(asked).toEqual([]);
  });
  it("reads back their own, and the list for people who review photos", async () => {
    db.tables.member_profiles = [{ id: id(60), org_id: ORG, user_id: "u1" }];
    db.tables.photo_choices = [
      { org_id: ORG, member_id: id(60), do_not_post: true, chosen_by_member: true, member_profiles: { full_name: "Me" } },
      { org_id: ORG, member_id: id(61), do_not_post: true, chosen_by_member: false, member_profiles: { full_name: "Al" } },
      { org_id: ORG, member_id: id(62), do_not_post: false, chosen_by_member: true, member_profiles: { full_name: "No" } }];
    expect(await (await choices.GET(send("GET", undefined, `?org_id=${ORG}`))).json()).toEqual({
      mine: true, canManage: true,
      people: [{ memberId: id(61), name: "Al", byThemselves: false }, { memberId: id(60), name: "Me", byThemselves: true }],
    });
    signInAs(db, "general_member");
    expect(await (await choices.GET(send("GET", undefined, `?org_id=${ORG}`))).json()).toEqual({ mine: true, canManage: false, people: [] });
  });
});
