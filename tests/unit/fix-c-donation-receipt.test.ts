import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ on: true, allowed: true, gifts: [] as Array<Record<string, unknown>>, sent: 0 }));

vi.mock("@/lib/api-org-role", () => ({ requireAnyPermission: async () => (state.allowed ? null : new Response("{}", { status: 403 })) }));
vi.mock("@/lib/platform-feature-flags", () => ({
  getStoredFeatureFlags: async () => ({}),
  resolveOrgFeatureFlags: () => ({ fundraising: state.on }),
}));
vi.mock("@/lib/email", () => ({ sendOneEmail: async () => (state.sent += 1, { ok: true }) }));
vi.mock("@/lib/supabase/server", () => {
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    rpc: async () => ({ data: state.gifts, error: null }),
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      q.select = q.eq = () => q;
      q.maybeSingle = async () => ({ data: { name: "Sample <Chapter>", settings: {}, timezone: "America/Chicago" }, error: null });
      q.then = (done: (v: unknown) => void) => done({ data: table === "philanthropy_campaigns" ? [{ id: "c1", title: "Spring drive", beneficiary: "Food bank" }] : [], error: null });
      return q;
    },
  };
  return { createClient: async () => client, createServiceClient: async () => client };
});
import { GET } from "@/app/(app)/philanthropy/receipts/route";

const get = () => GET(new Request("http://t.test/philanthropy/receipts?org_id=o1"));
beforeEach(() => Object.assign(state, {
  on: true, allowed: true, sent: 0,
  gifts: [{ donation_id: "d1a2b3c4-0000-0000-0000-000000000000", campaign_id: "c1", amount: "25.00", created_at: "2026-12-02T03:00:00Z", donor_name: "Sam <b>", donor_email: "sam@example.test", is_anonymous: false }],
}));

describe("receipts", () => {
  it("are drafted for a gift, and nothing is sent", async () => {
    const { on, gifts } = await (await get()).json();
    expect(on).toBe(true);
    const receipt = gifts[0].receipt;
    expect(receipt.subject).toBe("Thank you for your gift to Spring drive");
    for (const part of ["Dear Sam <b>,", "$25.00", "Dec 1, 2026", "Sample <Chapter>", "Food bank", "Receipt D1A2B3C4"]) {
      expect(receipt.text).toContain(part);
    }
    expect(receipt.text).not.toMatch(/is tax.deductible\./i);
    expect(receipt.html).toContain("Sam &lt;b&gt;");
    expect(receipt.html).not.toContain("<b>");
    expect(state.sent).toBe(0);
  });

  it("greet a gift with no name plainly", async () => {
    state.gifts = [{ ...state.gifts[0], donor_name: "Anonymous", is_anonymous: true, donor_email: null }];
    expect((await (await get()).json()).gifts[0].receipt.text).toContain("Hello,");
  });

  it("are off until the chapter has fundraising switched on, and only for those who see donors", async () => {
    state.on = false;
    expect(await (await get()).json()).toEqual({ on: false });
    state.allowed = false;
    expect((await get()).status).toBe(403);
  });
});
