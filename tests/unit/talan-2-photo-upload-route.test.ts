// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { ORG, signInAs } from "./02-route-access";

let db: FakeDb;
let stored: Array<{ path: string; bytes: Buffer }>;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ ...fakeClient(db, "user"), storage: { from: () => ({ upload: async (path: string, bytes: Buffer) => { stored.push({ path, bytes }); return { data: { path }, error: null }; } }) } }),
}));
const { POST } = await import("@/app/api/photos/upload/route");
const send = (bytes: number[], type = "image/jpeg", name = "a.jpg") => {
  const form = new FormData();
  form.set("org_id", ORG);
  form.set("file", new File([new Uint8Array(bytes)], name, { type }));
  return POST(new Request("https://t.test/api", { method: "POST", body: form }));
};
beforeEach(() => { db = createFakeDb(); stored = []; signInAs(db, "general_member"); db.tables.organizations = [{ id: ORG, settings: {} }]; });

it("stores a photo without where it was taken", async () => {
  const gps = [...Buffer.from("Exif\0\0GPS 41.8781")];
  const res = await send([0xff, 0xd8, 0xff, 0xe1, 0, gps.length + 2, ...gps, 0xff, 0xda, 0, 2, 5, 5, 0xff, 0xd9]);
  expect(res.status).toBe(201);
  expect([...stored[0].bytes]).toEqual([0xff, 0xd8, 0xff, 0xda, 0, 2, 5, 5, 0xff, 0xd9]);
});
it("says why it refuses one, and stores nothing", async () => {
  const reason = async (res: Response) => [res.status, (await res.json()).error];
  expect(await reason(await send([1], "image/heic", "a.heic"))).toEqual([400, "JPG, PNG, WebP or GIF only"]);
  expect(await reason(await send([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]))).toEqual([400, "This photo is damaged. Open it on your device, save a copy and try that one."]);
  expect(stored).toEqual([]);
});
