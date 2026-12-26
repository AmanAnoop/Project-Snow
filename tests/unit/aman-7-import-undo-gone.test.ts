import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) }, rpc }),
}));

import { POST } from "@/app/api/members/import/undo/route";

const call = () => POST(new Request("http://x/api/members/import/undo", { method: "POST", body: JSON.stringify({ batchId: "b1" }) }));

beforeEach(() => rpc.mockReset());

describe("undoing a roster import", () => {
  it("says an import already undone is gone, so the page stops offering it", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "22023", message: "This import was already undone" } });
    const res = await call();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "This import was already undone.", gone: true });
  });

  it("says an import past 7 days is gone", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "22023", message: "Imports can only be undone within 7 days" } });
    const res = await call();
    expect(res.status).toBe(409);
    expect((await res.json()).gone).toBe(true);
  });

  it("keeps offering it after a failure that could pass on a retry", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "timeout" } });
    const res = await call();
    expect(res.status).toBe(400);
    expect((await res.json()).gone).toBeUndefined();
  });

  it("still refuses people who can't edit the roster", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "not allowed" } });
    expect((await call()).status).toBe(403);
  });
});
