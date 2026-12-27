// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  orgId: "o1",
  type: "fraternity",
  status: "active" as string | null,
  settings: { platform_modules: { greekmatch: true } } as unknown,
  platform: {} as Record<string, boolean>,
  broken: "",
}));

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("tab=greekmatch") }));
vi.mock("@/lib/hooks/use-org", () => ({ useOrg: () => ({ orgId: state.orgId }) }));
vi.mock("@/components/nme/nme-progress-banner", () => ({ NmeProgressBanner: () => null }));
vi.mock("@/components/profile/profile-header", () => ({ ProfileHeader: () => null }));
vi.mock("@/components/profile/profile-form", () => ({ ProfileForm: () => null }));
vi.mock("@/components/profile/greekmatch-settings", () => ({ GreekMatchSettings: () => <p>GreekMatch settings</p> }));
vi.mock("@/components/profile/greekmatch-photos", () => ({ GreekMatchPhotos: () => null }));
vi.mock("@/lib/supabase/client", () => {
  const rows = () => ({ data: [{ org_id: "o1", role: "general_member", organizations: { name: "Sample", type: "fraternity" } }], error: null });
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "neq", "not", "in", "is", "order", "limit"]) q[m] = () => q;
  q.maybeSingle = async () => ({ data: null, error: null });
  q.then = (done: (v: unknown) => void) => done(rows());
  const client = { auth: { getUser: async () => ({ data: { user: { id: "me" } } }) }, from: () => q, rpc: () => q };
  return { createClient: () => client };
});
vi.mock("@/lib/supabase/server", () => {
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    from(table: string) {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) q[m] = () => q;
      q.maybeSingle = async () => {
        if (state.broken === table) return { data: null, error: { message: "read failed" } };
        if (table === "platform_settings") return { data: { value: state.platform }, error: null };
        if (table === "org_members") return { data: state.status ? { status: state.status } : null, error: null };
        return { data: { type: state.type, settings: state.settings }, error: null };
      };
      return q;
    },
  };
  return { createClient: async () => client, createServiceClient: async () => client };
});

import { GET } from "@/app/api/greekmatch/status/route";
import ProfilePage from "@/app/(app)/profile/page";

const ask = async () => (await (await GET(new Request("http://t.test/api?org_id=o1"))).json()).on;
const initial = structuredClone(state);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); Object.assign(state, initial); });

describe("whether GreekMatch is on for a chapter", () => {
  it("is yes for an active member of a Greek chapter that switched it on", async () => {
    expect(await ask()).toBe(true);
  });

  it.each([
    ["the chapter has not switched it on", { settings: {} }],
    ["the platform has switched it off", { platform: { greekmatch: false } }],
    ["the chapter is not Greek", { type: "club" }],
    ["the member is suspended", { status: "suspended" }],
    ["the person is from another chapter", { status: null }],
    ["the switch can't be read", { broken: "platform_settings" }],
    ["the membership can't be read", { broken: "org_members" }],
  ])("is no when %s", async (_why, change) => {
    Object.assign(state, change);
    expect(await ask()).toBe(false);
  });
});

describe("the profile's GreekMatch tab", () => {
  const show = (on: boolean) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ on })));
    render(<ProfilePage />);
  };

  it("is there, and a link to it opens it, while the module is on", async () => {
    show(true);
    expect(await screen.findByText("GreekMatch settings")).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith("/api/greekmatch/status?org_id=o1");
  });

  it("is hidden while it is off, even from a link to it", async () => {
    show(false);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText("GreekMatch")).toBeNull();
    expect(screen.queryByText("GreekMatch settings")).toBeNull();
  });
});
