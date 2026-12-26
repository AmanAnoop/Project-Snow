// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let pathname = "/dashboard";
const granted = new Set<string>();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => pathname }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ can: (p: string) => granted.has(p), loading: false }) }));
vi.mock("@/hooks/use-unread-notifications", () => ({ useUnreadNotifications: () => ({ count: 0 }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signOut: vi.fn() } }) }));
vi.mock("@/components/layout/sidebar-editor-modal", () => ({ SidebarEditorModal: () => null }));
vi.mock("@/components/theme/theme-toggle", () => ({ ThemeToggle: () => null }));

import { Sidebar } from "@/components/layout/sidebar";
import { AppProviders } from "@/components/providers/app-providers";
import { CreateAccessProvider } from "@/components/layout/create-button";

const org = { id: "o1", name: "Test chapter", type: "fraternity", settings: {} } as never;

beforeEach(() => {
  pathname = "/dashboard";
  granted.clear();
  window.localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false, all: {} }), { status: 200 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function sidebar(on: boolean) {
  const node = <Sidebar org={org} orgs={[org]} profile={null} orgType="fraternity" featureFlags={{ short_menu: on }} />;
  return render(on ? <CreateAccessProvider orgType="fraternity" featureFlags={{ short_menu: true }}>{node}</CreateAccessProvider> : node, { wrapper: AppProviders });
}

function mainLinks() {
  const nav = screen.getByRole("navigation", { name: "Main" });
  const more = nav.querySelector("#sidebar-more");
  return within(nav).getAllByRole("link").filter((a) => !more?.contains(a)).map((a) => a.textContent?.trim());
}

describe("sidebar with the short menu", () => {
  it("is today's menu while the switch is off", async () => {
    sidebar(false);
    await waitFor(() => expect(mainLinks()).toContain("Members"));
    expect(screen.queryByRole("button", { name: /create/i })).toBeNull();
  });

  it("gives a plain member five links with the switch on", async () => {
    sidebar(true);
    await waitFor(() => expect(mainLinks()).toEqual(["Home", "Events", "Dues", "Messages", "Alerts"]));
  });

  it("opens More by itself on a page behind a group link, with that link lit", async () => {
    pathname = "/engagement";
    sidebar(true);
    const more = await screen.findByRole("button", { name: "More" });
    expect(more.getAttribute("aria-expanded")).toBe("true");
    const points = within(document.getElementById("sidebar-more")!).getByRole("link", { name: /Points/ });
    expect(points.getAttribute("aria-current")).toBe("page");
  });
});
