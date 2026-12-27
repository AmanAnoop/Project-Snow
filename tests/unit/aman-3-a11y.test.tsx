// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/dashboard" }));
vi.mock("@/hooks/use-unread-notifications", () => ({ useUnreadNotifications: () => ({ count: 3 }) }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ can: () => true, loading: false }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signOut: vi.fn() } }) }));
vi.mock("@/components/layout/sidebar-editor-modal", () => ({ SidebarEditorModal: () => null }));
vi.mock("@/components/theme/theme-toggle", () => ({ ThemeToggle: () => null }));

import { BottomNav } from "@/components/layout/bottom-nav";
import { Sidebar } from "@/components/layout/sidebar";
import { AppProviders } from "@/components/providers/app-providers";
import { GettingStarted } from "@/components/dashboard/getting-started";
import { MyTodos } from "@/components/dashboard/my-todos";
import { NeedsAttention } from "@/components/dashboard/needs-attention";
import { PeoplePicker, QuickChoices, QuickSheet } from "@/components/ui";

/**
 * Every axe rule that can run without a real browser. Colour contrast is
 * checked from the tokens below. Touch size needs real layout, so it is left
 * to a browser check.
 */
async function violations(node: Element) {
  const result = await axe.run(node, { rules: { "color-contrast": { enabled: false }, region: { enabled: false }, "target-size": { enabled: false } } });
  return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false, all: {} }), { status: 200 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("accessibility of the shell and Home", () => {
  it("bottom bar has no problems axe can find", async () => {
    const { container } = render(<BottomNav orgType="fraternity" onMore={() => {}} />);
    expect(await violations(container)).toEqual([]);
  });

  it("sidebar has no problems axe can find", async () => {
    const org = { id: "o1", name: "Test chapter", type: "fraternity", settings: {} } as never;
    const { container } = render(<Sidebar org={org} orgs={[org]} profile={null} orgType="fraternity" featureFlags={{}} />, { wrapper: AppProviders });
    expect(await violations(container)).toEqual([]);
  });

  it("Home sections have no problems axe can find", async () => {
    const { container } = render(
      <main>
        <NeedsAttention items={[{ id: "a", title: "2 tasks are past due", href: "/tasks", action: "Open tasks", tone: "urgent" }]} />
        <MyTodos todos={[{ id: "t", kind: "task", title: "Book the venue", href: "/tasks", due: "2026-12-28", urgency: "soon" } as never]} />
        <GettingStarted steps={[{ id: "roster", label: "Build your roster", description: "Invite members", href: "/roster", done: false }]} />
      </main>,
    );
    expect(await violations(container)).toEqual([]);
  });

  it("the quick sheet and people picker have no problems axe can find", async () => {
    render(
      <QuickSheet<{ who: string[]; kind: string | null }>
        open
        onClose={() => {}}
        title="Assign task"
        initial={{ who: [], kind: null }}
        submitLabel="Assign"
        steps={[
          {
            id: "who",
            question: "Who should do this?",
            content: ({ values, set }) => (
              <>
                <PeoplePicker label="Who should do this?" people={[{ id: "m1", name: "Jo Park" }, { id: "m2", name: "Ana Ruiz" }]} value={values.who} onChange={(who) => set({ who })} />
                <QuickChoices label="Kind" value={values.kind} options={[{ value: "a", label: "Now" }, { value: "b", label: "Later" }]} onChange={(kind) => set({ kind })} />
              </>
            ),
          },
        ]}
        onSubmit={() => undefined}
      />,
    );
    expect(await violations(screen.getByRole("dialog"))).toEqual([]);
  });

  it("the bottom bar's items can be reached by keyboard and say where you are", () => {
    const onMore = vi.fn();
    render(<BottomNav orgType="fraternity" onMore={onMore} />);
    const links = screen.getAllByRole("link");
    expect(links.every((a) => a.getAttribute("href") && a.tabIndex !== -1)).toBe(true);
    expect(screen.getByRole("link", { name: "Home" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Alerts, 3 unread" })).toBeTruthy();
    const more = screen.getByRole("button", { name: "More" });
    expect(more.tabIndex).not.toBe(-1);
    fireEvent.click(more);
    expect(onMore).toHaveBeenCalled();
  });
});

describe("colour contrast of the text tokens", () => {
  const fs = require("node:fs") as typeof import("node:fs");
  const css = fs.readFileSync("app/globals.css", "utf8");
  const light = css.slice(css.indexOf(":root"), css.indexOf("}", css.indexOf(":root")));
  const darkStart = css.indexOf('[data-theme="dark"] {');
  const dark = css.slice(darkStart, css.indexOf("}", darkStart));
  const token = (block: string, name: string) => block.match(new RegExp(`--color-${name}:\\s*(#[0-9A-Fa-f]{6})`))?.[1] ?? "";
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };

  /** color-mix(in srgb, color pct%, base), as the badges draw their background. */
  const mix = (color: string, pct: number, base: string) => {
    const part = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
    return "#" + [1, 3, 5].map((i) => Math.round(part(color, i) * pct + part(base, i) * (1 - pct)).toString(16).padStart(2, "0")).join("");
  };

  for (const [theme, block] of [["light", light], ["dark", dark]] as const) {
    it(`meets 4.5 to 1 for every badge's text on its own tint in ${theme} mode`, () => {
      for (const [tone, pct] of [["success", 0.12], ["warning", 0.12], ["error", 0.1], ["info", 0.1]] as const) {
        const color = token(block, tone);
        expect(ratio(color, mix(color, pct, token(block, "bg"))), `${theme} ${tone} badge`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it(`meets 4.5 to 1 for every text color on every background in ${theme} mode`, () => {
      for (const text of ["text-primary", "text-secondary", "text-tertiary", "success", "warning", "error"]) {
        for (const bg of ["bg", "bg-subtle", "bg-raised"]) {
          expect(ratio(token(block, text), token(block, bg)), `${theme} ${text} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  }
});
