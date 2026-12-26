import { beforeEach, describe, expect, it, vi } from "vitest";

let signedIn: string | null;
let calls: Array<{ client: string; table: string; op: string; filters: Array<[string, string, unknown]> }>;

function fake(client: "user" | "service") {
  return {
    auth: { getUser: async () => ({ data: { user: signedIn ? { id: signedIn } : null } }) },
    from(table: string) {
      const entry = { client, table, op: "select", filters: [] as Array<[string, string, unknown]> };
      calls.push(entry);
      const q = {
        upsert: () => { entry.op = "upsert"; return q; },
        delete: () => { entry.op = "delete"; return q; },
        eq: (c: string, v: unknown) => { entry.filters.push(["eq", c, v]); return q; },
        neq: (c: string, v: unknown) => { entry.filters.push(["neq", c, v]); return q; },
        then: (resolve: (x: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve),
      };
      return q;
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fake("user"), createServiceClient: async () => fake("service") }));

import { POST } from "@/app/api/push/subscribe/route";

const subscribe = () => POST(new Request("https://t.test/api/push/subscribe", {
  method: "POST",
  body: JSON.stringify({ endpoint: "https://push.test/abc", keys: { p256dh: "k", auth: "a" } }),
}));

beforeEach(() => { signedIn = "u-new"; calls = []; });

describe("a phone that changes hands", () => {
  it("turning on alerts takes the phone away from anyone else who had it", async () => {
    expect((await subscribe()).status).toBe(200);
    expect(calls.map((c) => [c.client, c.op])).toEqual([["user", "upsert"], ["service", "delete"]]);
    expect(calls[1].filters).toEqual([["eq", "endpoint", "https://push.test/abc"], ["neq", "user_id", "u-new"]]);
  });

  it("a signed-out person can't turn alerts on or clear anyone's", async () => {
    signedIn = null;
    expect((await subscribe()).status).toBe(401);
    expect(calls).toEqual([]);
  });
});
