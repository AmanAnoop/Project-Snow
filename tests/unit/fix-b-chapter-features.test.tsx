// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "11111111-1111-4111-8111-111111111111";
const STAFF = "staff@touse.test";
const db = vi.hoisted(() => ({ user: null as object | null, calls: [] as Array<{ fn: string; args: Record<string, unknown> }>, read: [] as string[], modules: { vendors: true } as Record<string, unknown>, fails: false, run: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: db.user } }) } }),
  createServiceClient: async () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      db.calls.push({ fn, args });
      if (db.fails) return { data: null, error: { code: "XX000", message: "secret detail" } };
      if (args.p_org_id !== "11111111-1111-4111-8111-111111111111") return { data: null, error: null };
      db.modules = { ...db.modules, ...(args.p_changes as object) };
      return { data: db.modules, error: null };
    },
    from: (table: string) => {
      db.read.push(table);
      const rows: Record<string, unknown> = {
        organizations: { id: "11111111-1111-4111-8111-111111111111", name: "Test chapter", settings: { platform_modules: db.modules, private_note: "hidden" } },
        platform_settings: { value: { short_menu: true } },
        scheduled_job_runs: db.run,
        audit_logs: [{ id: "l1", actor_id: "s1", metadata: { changes: { vendors: true } }, created_at: "2026-12-27T10:00:00Z" }], profiles: [{ id: "s1", full_name: "Aman" }],
      };
      const q: Record<string, unknown> = { maybeSingle: async () => (rows[table] === "broken" ? { data: null, error: { code: "57014" } } : { data: rows[table], error: null }), then: (done: (v: unknown) => void) => done({ data: rows[table], error: null }) };
      for (const m of ["select", "eq", "in", "not", "order", "limit"]) q[m] = () => q;
      return q;
    },
  }),
}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT FOUND"); } }));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn() }) }));
import toast from "react-hot-toast";
import ChapterFeaturesPage from "@/app/(app)/platform-admin/chapters/[orgId]/page";
import { GET, PATCH } from "@/app/api/platform-admin/org-modules/route";
import { PATCH as patchFlags } from "@/app/api/platform-admin/feature-flags/route";
import { ChapterFeatures } from "@/components/platform-admin/chapter-features";
import { FEATURE_GROUPS, NOT_BY_CHAPTER, refusesChange } from "@/lib/chapter-features";
import { DEFAULT_FEATURE_FLAGS } from "@/lib/platform-feature-flags";

const confirmed = { id: "s1", email: STAFF, email_confirmed_at: "2026-01-01" };
const get = (id = ORG) => GET(new Request(`https://t.test/api?org_id=${id}`));
const patch = (body: unknown) => PATCH(new Request("https://t.test/api", { method: "PATCH", body: JSON.stringify(body) }));
const page = () => ChapterFeaturesPage({ params: Promise.resolve({ orgId: ORG }) });
beforeEach(() => { Object.assign(db, { user: confirmed, calls: [], read: [], modules: { vendors: true }, fails: false, run: { outcome: "completed", finished_at: new Date().toISOString() } }); vi.stubEnv("PLATFORM_ADMIN_EMAILS", STAFF); vi.spyOn(console, "error").mockImplementation(() => {}); vi.mocked(toast).mockClear(); });
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("who can see and use it", () => {
  it.each([
    ["someone signed out", null, 401], ["a chapter's owner", { id: "u1", email: "owner@chapter.test", email_confirmed_at: "2026-01-01" }, 403],
    ["someone who typed a staff address but never confirmed it", { ...confirmed, email_confirmed_at: null }, 403], ["an account without an address", { id: "u2" }, 401],
  ])("not %s", async (_who, user, status) => {
    db.user = user;
    expect((await get()).status).toBe(status);
    expect((await patch({ orgId: ORG, modules: { short_menu: true } })).status).toBe(status);
    await expect(page()).rejects.toThrow("NOT FOUND");
    expect([db.calls, db.read]).toEqual([[], []]);
  });
  it("nobody while no staff are set", async () => {
    vi.stubEnv("PLATFORM_ADMIN_EMAILS", "");
    expect((await get()).status).toBe(403);
    await expect(page()).rejects.toThrow("NOT FOUND");
  });
  it("confirmed platform staff", async () => {
    await expect(page()).resolves.toBeTruthy();
    const res = await get();
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ org: { name: "Test chapter" }, modules: { vendors: true }, platform: { short_menu: true, fast_events: false }, history: [{ by: "Aman", changes: { vendors: true } }] });
    expect(text).not.toContain("private_note");
  });
});

describe("a change", () => {
  it("is saved in one step with who made it", async () => {
    expect(await (await patch({ orgId: ORG, modules: { short_menu: true } })).json()).toEqual({ orgId: ORG, modules: { vendors: true, short_menu: true } });
    expect(db.calls).toEqual([{ fn: "platform_set_org_modules", args: { p_org_id: ORG, p_changes: { short_menu: true }, p_actor: "s1" } }]);
  });
  it.each(["greekmatch", "ai_assistant", "officer_ai", "outside_ai", "stripe_payments", "native_app", "bank_connections", "meals", "made_up"])("can't turn on %s, also not next to one that can", async (key) => {
    const res = await patch({ orgId: ORG, modules: { short_menu: true, [key]: true } });
    expect(res.status).toBe(400);
    expect(db.calls).toEqual([]);
  });
  it("can always turn one off, except the phone app", async () => {
    expect((await patch({ orgId: ORG, modules: { greekmatch: false } })).status).toBe(200);
    expect((await patch({ orgId: ORG, modules: { native_app: false } })).status).toBe(400);
  });
  it.each([[{ orgId: ORG }], [{ orgId: ORG, modules: {} }], [{ orgId: ORG, modules: { short_menu: "yes" } }], [{ orgId: "x", modules: { short_menu: true } }], [null]])("refuses %j", async (body) => {
    expect((await patch(body)).status).toBe(400);
    expect(db.calls).toEqual([]);
  });
  it("says so when it fails or the chapter is gone", async () => {
    expect((await patch({ orgId: ORG.replace("1", "2"), modules: { short_menu: true } })).status).toBe(404);
    db.fails = true;
    const res = await patch({ orgId: ORG, modules: { short_menu: true } });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("secret detail");
  });
});

describe("Safe Rides waits for the job that removes addresses and phones", () => {
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const on = () => patch({ orgId: ORG, modules: { short_menu: true, safe_rides: true } });
  it.each([
    ["never ran", null, /never run/], ["failed last time", { outcome: "failed", finished_at: ago(5) }, /failed the last time/],
    ["last worked three hours ago", { outcome: "completed", finished_at: ago(180) }, /last two hours/], ["can't be checked", "broken", /couldn't check/],
  ])("can't be turned on when it %s, for a chapter or the platform", async (_when, run, words) => {
    db.run = run;
    const res = await on();
    expect([res.status, (await res.json()).error]).toEqual([409, expect.stringMatching(words)]);
    const all = await patchFlags(new Request("https://t.test/api", { method: "PATCH", body: JSON.stringify({ flags: { safe_rides: true } }) }));
    expect([all.status, (await all.json()).error]).toEqual([409, expect.stringMatching(words)]);
    expect(db.calls).toEqual([]);
    expect((await (await get()).json()).notNow.safe_rides).toMatch(words);
  });
  it("can be turned on after a good run, and always off", async () => {
    db.run = { outcome: "completed", finished_at: ago(40) };
    expect((await on()).status).toBe(200);
    expect((await (await get()).json()).notNow).toEqual({});
    db.run = null;
    expect((await patch({ orgId: ORG, modules: { safe_rides: false } })).status).toBe(200);
    expect((await patch({ orgId: ORG, modules: { short_menu: true } })).status).toBe(200);
  });
});

describe("the list", () => {
  const all = FEATURE_GROUPS.flatMap((g) => g.features);
  it("has every switch once, in words and not code", () => {
    const keys = all.map((f) => f.key).filter((k) => k !== "bank_connections");
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys, ...NOT_BY_CHAPTER].sort()).toEqual(Object.keys(DEFAULT_FEATURE_FLAGS).sort());
    for (const f of all) expect(`${f.name} ${f.members} ${f.officers ?? ""} ${f.setup ?? ""} ${f.why ?? ""}`).not.toMatch(/_|\b(PNM|CRM|flag|module|RSVP)\b/);
  });
  it("calls a feature ready only when a screen or route really asks for its switch", () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : /\.tsx?$/.test(f.name) ? [join(dir, f.name)] : []));
    const code = [...files("app"), ...files("components"), ...files("lib")].filter((f) => !/chapter-features|platform-feature-(flags|routes)/.test(f)).map((f) => readFileSync(f, "utf8")).join("\n");
    const routes = readFileSync("lib/platform-feature-routes.ts", "utf8");
    for (const f of all.filter((x) => x.state === "ready")) expect([f.key, new RegExp(`["'.]${f.key}\\b`).test(code) || new RegExp(`^  ${f.key}: \\["/`, "m").test(routes)]).toEqual([f.key, true]);
  });
  it("explains each refusal", () => {
    expect(refusesChange("greekmatch", true)).toMatch(/safety review/);
    expect(refusesChange("meals", true)).toMatch(/isn't built yet/);
    expect(refusesChange("short_menu", true)).toBeNull();
    expect(refusesChange("safe_rides", true)).toBeNull();
  });
});

describe("the screen", () => {
  const show = async () => {
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => (init?.method === "PATCH" ? PATCH(new Request("https://t.test/api", { method: "PATCH", body: init.body })) : GET(new Request(`https://t.test${url}`))));
    const view = render(<ChapterFeatures orgId={ORG} />);
    await screen.findByText("Features for Test chapter");
    return view;
  };
  const toggle = (name: string) => screen.getByRole("switch", { name: `${name} for Test chapter` });
  it("says why Safe Rides can't be turned on, and its switch does nothing", async () => {
    db.run = null;
    await show();
    expect(screen.getByText(/has never run/)).toBeTruthy();
    expect((toggle("Safe Rides") as HTMLButtonElement).disabled).toBe(true);
    expect((toggle("Short menu") as HTMLButtonElement).disabled).toBe(false);
  });
  it("shows what changes first, turns it on for this chapter, and can take it back", async () => {
    await show();
    fireEvent.click(toggle("Short menu"));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Turn on Short menu?")).toBeTruthy();
    expect(within(dialog).getByText(/one Create button/)).toBeTruthy();
    expect(db.calls).toEqual([]);
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Turn on" })); });
    expect(toggle("Short menu").getAttribute("aria-checked")).toBe("true");
    const said = render(vi.mocked(toast).mock.calls[0][0] as never);
    expect(said.container.textContent).toContain("Short menu is on for Test chapter");
    await act(async () => { fireEvent.click(said.getByRole("button", { name: "Undo" })); });
    expect(toggle("Short menu").getAttribute("aria-checked")).toBe("false");
    expect(db.calls.map((c) => c.args.p_changes)).toEqual([{ short_menu: true }, { short_menu: false }]);
  });
  it("Cancel changes nothing", async () => {
    await show();
    fireEvent.click(toggle("Vendors"));
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Cancel" })); });
    expect(db.calls).toEqual([]);
  });
  it("stays off and says why when it wasn't saved", async () => {
    await show();
    db.fails = true;
    fireEvent.click(toggle("Short menu"));
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Turn on" })); });
    expect((await screen.findByRole("alert")).textContent).toContain("wasn't changed");
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });
  it("says when the platform switch keeps it hidden", async () => {
    db.modules = { fast_events: true };
    await show();
    const row = toggle("Quick new event").closest("li")!;
    expect(within(row).getByText("Chosen, but hidden: the platform switch is off")).toBeTruthy();
    expect(within(row).getByRole("link", { name: "Open Feature flags" }).getAttribute("href")).toBe("/platform-admin?tab=flags");
  });
  it("offers no switch for what isn't ready or isn't built", async () => {
    await show();
    expect(screen.getAllByText("Not ready")).toHaveLength(6);
    for (const name of ["GreekMatch", "Card payments", "Bank connections", "AI assistant", "Meals", "Phone app"]) expect(screen.queryByRole("switch", { name: `${name} for Test chapter` })).toBeNull();
    expect(screen.getByText("Vendors turned on")).toBeTruthy();
  });
  it("lets staff turn off something not ready that was on, with no Undo", async () => {
    db.modules = { greekmatch: true };
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    await act(async () => { fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Turn off" })); });
    expect(db.calls.map((c) => c.args.p_changes)).toEqual([{ greekmatch: false }]);
    expect(toast).not.toHaveBeenCalled();
  });
  it("has no problems axe can find", async () => {
    const { container } = await show();
    const { violations } = await axe.run(container, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(violations.map((v) => v.id)).toEqual([]);
  });
});
