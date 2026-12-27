import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  profile: { photos: [] as string[] } as { photos: string[] } | null,
  uploads: [] as Array<{ path: string; bytes: Buffer }>,
  signed: [] as string[][],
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
    storage: {
      from: () => ({
        upload: async (path: string, bytes: Buffer) => { state.uploads.push({ path, bytes }); return { error: null }; },
        createSignedUrls: async (paths: string[]) => { state.signed.push(paths); return { data: paths.map((path) => ({ path, signedUrl: `signed:${path}`, error: null })), error: null }; },
        remove: async () => ({ error: null }),
      }),
    },
  }),
}));

import { POST } from "@/app/api/greekmatch/photos/route";
import { signPhotos } from "@/app/api/greekmatch/photo-files";

const send = (bytes: Uint8Array, name = "my house.jpg") => {
  const body = new FormData();
  body.append("file", new File([bytes as BlobPart], name, { type: "image/jpeg" }));
  return POST(new Request("http://t.test/api", { method: "POST", body }));
};
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xfe, 0, 6, 0x68, 0x6f, 0x6d, 0x65, 0xff, 0xd9]);

beforeEach(() => { state.profile = { photos: [] }; state.uploads = []; state.signed = []; });

describe("adding a GreekMatch photo", () => {
  it("stores the cleaned picture under a name the app chose", async () => {
    expect((await send(jpeg)).status).toBe(200);
    expect(state.uploads).toHaveLength(1);
    expect(state.uploads[0].path).toMatch(/^greekmatch\/u1\/[0-9a-f-]{36}\.jpg$/);
    expect(state.uploads[0].bytes).toEqual(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  });

  it("refuses a file that is not a picture, whatever it calls itself", async () => {
    expect((await send(Buffer.from("<html></html>"))).status).toBe(400);
    expect(state.uploads).toEqual([]);
  });

  it("refuses one that is too large", async () => {
    expect((await send(Buffer.alloc(4 * 1024 * 1024 + 1))).status).toBe(413);
    expect(state.uploads).toEqual([]);
  });

  it("asks for a saved profile first", async () => {
    state.profile = null;
    expect((await send(jpeg)).status).toBe(409);
    expect(state.uploads).toEqual([]);
  });

  it("links only files in that person's own folder", async () => {
    expect(await signPhotos("u2", ["greekmatch/u2/a.jpg", "greekmatch/u1/b.jpg", "greekmatch/u2/../u1/b.jpg", "https://x.test/c.jpg"]))
      .toEqual(["signed:greekmatch/u2/a.jpg"]);
  });
});
