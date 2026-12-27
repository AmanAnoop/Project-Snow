import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ uploads: 0 }));

// As on a server where the library didn't install.
vi.mock("sharp", () => { throw new Error("Cannot find module 'sharp'"); });
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } }),
  createServiceClient: async () => ({ storage: { from: () => ({ upload: async () => { state.uploads += 1; return { error: null }; } }) } }),
}));

import { POST } from "@/app/api/greekmatch/photos/route";

describe("adding a photo where the image library is missing", () => {
  it("is refused in plain words, and the original is never stored", async () => {
    const body = new FormData();
    body.append("file", new File([new Uint8Array([0xff, 0xd8, 0xff])], "a.jpg", { type: "image/jpeg" }));
    const res = await POST(new Request("http://t.test/api", { method: "POST", body }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("Photos can't be added right now. Try again later.");
    expect(state.uploads).toBe(0);
  });
});
