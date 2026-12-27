// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  orgId: "o1",
  type: "fraternity",
  status: "active" as string | null,
  settings: { platform_modules: { greekmatch: true } } as unknown,
  platform: {} as Record<string, boolean>,
  broken: "",
  savedChapter: null as string | null,
  writes: [] as Array<{ org_id: string }>,
}));

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("tab=greekmatch") }));
vi.mock("@/hooks/use-org", () => ({ useOrg: () => ({ orgId: state.orgId }) }));
vi.mock("@/components/nme/nme-progress-banner", () => ({ NmeProgressBanner: () => null }));
vi.mock("@/components/profile/profile-header", () => ({ ProfileHeader: () => null }));
vi.mock("@/components/profile/profile-form", () => ({ ProfileForm: () => null }));
vi.mock("@/components/profile/greekmatch-settings", () => ({ GreekMatchSettings: ({ onSave }: { onSave: () => void }) => <><p>GreekMatch settings</p><button onClick={onSave}>Save GreekMatch</button></> }));
vi.mock("@/components/profile/greekmatch-photos", () => ({ GreekMatchPhotos: () => null }));
vi.mock("@/lib/supabase/client", () => {
  const chapter = (id: string) => ({ org_id: id, role: "general_member", organizations: { name: id, type: "fraternity" } });
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    from(table: string) {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "neq", "not", "in", "is", "order", "limit"]) q[m] = () => q;
      q.upsert = async (row: { org_id: string }) => { state.writes.push(row); return { error: null }; };
      q.maybeSingle = async () => ({
        data: table === "greekmatch_profiles" && state.savedChapter ? { org_id: state.savedChapter, display_name: "Me" } : null,
        error: null,
      });
      q.then = (done: (v: unknown) => void) => done({ data: table === "org_members" ? [chapter("o1"), chapter("o2")] : null, error: null });
      return q;
    },
    rpc: () => ({ maybeSingle: async () => ({ data: null, error: null }), then: (done: (v: unknown) => void) => done({ data: null, error: null }) }),
  };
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
    ["the member is not active", { status: "inactive" }],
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

  const settings = () => screen.queryByText("GreekMatch settings");
  const stubOn = (on: (org: string) => boolean) =>
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json({ on: on(url.split("org_id=")[1]) })));

  it("saves under the chapter being viewed", async () => {
    state.orgId = "o2";
    show(true);
    fireEvent.click(await screen.findByRole("button", { name: "Save GreekMatch" }));
    await waitFor(() => expect(state.writes.map((w) => w.org_id)).toEqual(["o2"]));
  });

  it("returns to Profile on switching to a chapter where it is off", async () => {
    stubOn((org) => org === "o1");
    const view = render(<ProfilePage />);
    await screen.findByText("GreekMatch settings");
    state.orgId = "o2";
    view.rerender(<ProfilePage />);
    await waitFor(() => expect(settings()).toBeNull());
    state.orgId = "o1";
    view.rerender(<ProfilePage />);
    expect(await screen.findByRole("tab", { name: "GreekMatch" })).toBeTruthy();
  });

  it("is offered only for the chapter a saved profile belongs to", async () => {
    state.savedChapter = "o2";
    stubOn(() => true);
    const view = render(<ProfilePage />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("GreekMatch")).toBeNull();
    state.orgId = "o2";
    view.rerender(<ProfilePage />);
    expect(await screen.findByText("GreekMatch")).toBeTruthy();
  });
});
