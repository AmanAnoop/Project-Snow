import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  profile: { photos: [] as string[] } as { photos: string[] } | null,
  uploads: [] as Array<{ path: string; bytes: Buffer }>,
  processed: [] as string[],
  removed: [] as string[],
  moved: [] as string[][],
  broken: "",
  held: false,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from() {
      const q: Record<string, unknown> = {};
      q.select = q.eq = () => q;
      q.update = (row: { photos: string[] }) => { state.profile = row; return q; };
      q.maybeSingle = q.single = async () => ({ data: state.profile, error: null });
      return q;
    },
  }),
  createServiceClient: async () => ({
    rpc: async () => (state.broken === "report" ? { data: null, error: { message: "no" } } : { data: state.held, error: null }),
    from() {
      const q: Record<string, unknown> = {};
      let asked: string[] = [];
      q.select = () => q;
      q.in = (_c: string, paths: string[]) => { asked = paths; return q; };
      q.insert = async (row: { path: string }) => (state.broken === "record" ? { error: { message: "no" } } : (state.processed.push(row.path), { error: null }));
      q.delete = () => ({ eq: async (_c: string, path: string) => { state.processed = state.processed.filter((p) => p !== path); return { error: null }; } });
      q.then = (done: (v: unknown) => void) => done({ data: asked.filter((p) => state.processed.includes(p)).map((path) => ({ path })), error: null });
      return q;
    },
    storage: {
      from: () => ({
        upload: async (path: string, bytes: Buffer) => { state.uploads.push({ path, bytes }); return { error: null }; },
        createSignedUrls: async (paths: string[]) => ({ data: paths.map((path) => ({ path, signedUrl: `signed:${path}`, error: null })), error: null }),
        move: async (from: string, to: string) => (state.broken === "remove" ? { error: { message: "no" } } : (state.moved.push([from, to]), { error: null })),
        remove: async (paths: string[]) => (state.broken === "remove" ? { error: { message: "no" } } : (state.removed.push(...paths), { error: null })),
      }),
    },
  }),
}));

import { DELETE, POST } from "@/app/api/greekmatch/photos/route";
import { signPhotos } from "@/app/api/greekmatch/photo-files";

const send = (bytes: Uint8Array) => {
  const body = new FormData();
  body.append("file", new File([bytes as BlobPart], "my house.jpg", { type: "image/jpeg" }));
  return POST(new Request("http://t.test/api", { method: "POST", body }));
};
const remove = (index: string) => DELETE(new Request(`http://t.test/api?index=${index}`, { method: "DELETE" }));
const jpeg = () => sharp({ create: { width: 8, height: 8, channels: 3, background: "#000" } }).jpeg().toBuffer();
const A = "greekmatch/u1/a.jpg";

beforeEach(() => { state.profile = { photos: [] }; state.uploads = []; state.processed = []; state.removed = []; state.moved = []; state.broken = ""; state.held = false; });

describe("adding a GreekMatch photo", () => {
  it("stores the redrawn picture under a name the app chose, and records that it was processed", async () => {
    expect((await send(await jpeg())).status).toBe(200);
    expect(state.uploads[0].path).toMatch(/^greekmatch\/u1\/[0-9a-f-]{36}\.jpg$/);
    expect(state.processed).toEqual([state.uploads[0].path]);
  });

  it("keeps nothing it could not record", async () => {
    state.broken = "record";
    expect((await send(await jpeg())).status).toBe(502);
    expect(state.removed).toEqual([state.uploads[0].path]);
    expect(state.profile).toEqual({ photos: [] });
  });

  it.each([
    ["not a picture", async () => Buffer.from("<html></html>"), 400],
    ["too large", async () => Buffer.alloc(4 * 1024 * 1024 + 1), 413],
  ])("refuses one that is %s", async (_why, file, status) => {
    expect((await send(await file())).status).toBe(status);
    expect(state.uploads).toEqual([]);
  });

  it("asks for a saved profile first", async () => {
    state.profile = null;
    expect((await send(await jpeg())).status).toBe(409);
    expect(state.uploads).toEqual([]);
  });
});

describe("links to photos", () => {
  it("are made only for processed files in that person's own folder", async () => {
    state.processed = ["greekmatch/u2/a.jpg", "greekmatch/u1/b.jpg"];
    expect(await signPhotos("u2", ["greekmatch/u2/old.jpg", "greekmatch/u2/a.jpg", "greekmatch/u1/b.jpg", "https://x.test/c.jpg"]))
      .toEqual(["", "signed:greekmatch/u2/a.jpg"]);
  });
});

describe("removing a photo", () => {
  beforeEach(() => { state.profile = { photos: [A] }; state.processed = [A]; });

  it("deletes the file and its listing", async () => {
    expect((await remove("0")).status).toBe(200);
    expect([state.removed, state.profile, state.processed]).toEqual([[A], { photos: [] }, []]);
  });

  it.each(["", "1", "-1", "0abc", "0.5", "1e0"])("refuses the position %j", async (index) => {
    expect((await remove(index)).status).toBe(400);
    expect(state.removed).toEqual([]);
  });

  it("answers the same while a report is open, and sets the file aside", async () => {
    const ordinary = await (await remove("0")).json();
    state.profile = { photos: [A] }; state.processed = [A]; state.removed = []; state.held = true;
    const res = await remove("0");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(ordinary);
    expect([state.removed, state.profile, state.processed]).toEqual([[], { photos: [] }, []]);
    expect(state.moved).toEqual([[A, "greekmatch-held/u1/a.jpg"]]);
    // Nothing signs it for the profile again, exactly as when it is deleted.
    expect(await signPhotos("u1", [A])).toEqual([""]);
  });

  it("removes nothing when it can't tell whether a report is open", async () => {
    state.broken = "report";
    expect((await remove("0")).status).toBe(502);
    expect([state.removed, state.profile]).toEqual([[], { photos: [A] }]);
  });

  it("says so, and keeps the listing, when the file could not be removed", async () => {
    state.broken = "remove";
    const res = await remove("0");
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/couldn't remove/i);
    expect(state.profile).toEqual({ photos: [A] });
  });
});
