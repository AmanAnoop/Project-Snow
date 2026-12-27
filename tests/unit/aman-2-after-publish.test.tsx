// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import axe from "axe-core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("qrcode.react", () => ({ QRCodeSVG: () => null }));
import { FastNewEvent } from "@/components/events/fast-new-event";
import { coHostsOf, coHostsOn, readCoHosts, sameCoHosts } from "@/lib/event-cohosts";

const ORG = "11111111-1111-4111-8111-111111111111";
const PHI = "22222222-2222-4222-8222-222222222222";
const CHI = "33333333-3333-4333-8333-333333333333";
const ACCESS = { canInvite: false, canPost: true, audience: { count: 12, faces: [], notJoined: 0 } };
let access: Response | (() => Response);
let chapters: () => Response;
let published: Record<string, unknown>;
let sent: Array<{ url: string; body: Record<string, unknown> }>;
let now = 1_000_000;

beforeEach(() => {
  now = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => (now += 1000));
  sent = [];
  access = () => Response.json(ACCESS);
  chapters = () => Response.json([{ id: PHI, name: "Alpha Phi", campus: "State" }, { id: CHI, name: "Chi Omega", campus: null }]);
  published = { id: "e1", heldForApproval: false };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      sent.push({ url, body: JSON.parse(String(init.body)) });
      return Response.json(url === "/api/events" ? published : { id: "a1" }, { status: 201 });
    }
    if (url.startsWith("/api/interchapter/orgs")) return chapters();
    return typeof access === "function" ? access() : access;
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const page = (coHosts = true) => render(<FastNewEvent orgId={ORG} orgType="fraternity" timeZone="America/Chicago" start={{ usualPlace: "The house", last: null, coHosts }} />);
async function publishMeeting() {
  page();
  tap("Chapter meeting");
  tap("Publish event");
  await screen.findByRole("button", { name: /Copy link/ });
}

describe("Post to the chapter after publishing (#226)", () => {
  it("opens the message sheet filled in with the event, and posts it once", async () => {
    await publishMeeting();
    fireEvent.click(await screen.findByRole("button", { name: "Post to the chapter" }));
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Weekly Chapter Meeting");
    const message = (screen.getByLabelText("Message") as HTMLTextAreaElement).value;
    expect(message).toContain("The house");
    expect(message).toContain("/events/e1");
    // There is no full announcement form on this page to move to.
    expect(screen.queryByRole("button", { name: /More options/ })).toBeNull();
    tap("Next");
    expect(await screen.findByText("12 people")).toBeTruthy();
    tap("Post to 12 people");
    expect(await screen.findByText("Posted to the chapter")).toBeTruthy();
    expect(sent.filter((s) => s.url === "/api/comms/announcements").map((s) => s.body)).toEqual([
      { orgId: ORG, title: "Weekly Chapter Meeting", body: message, audience: "all", pinned: false },
    ]);
    expect(screen.queryByRole("button", { name: "Post to the chapter" })).toBeNull();
  });

  it.each([
    ["the person can't post", () => Response.json({ ...ACCESS, canPost: false, audience: null })],
    ["the message sheet is off", () => Response.json({ error: "off" }, { status: 404 })],
  ])("isn't offered when %s", async (_why, answer) => {
    access = answer;
    await publishMeeting();
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/api/members/quick-sheets"), expect.anything()));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("button", { name: "Post to the chapter" })).toBeNull();
  });

  it("isn't offered while the event waits for approval", async () => {
    published = { id: "e1", heldForApproval: true };
    await publishMeeting();
    expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining("/api/members/quick-sheets"), expect.anything());
    expect(screen.queryByRole("button", { name: "Post to the chapter" })).toBeNull();
  });
});

describe("the co-host chip (#226)", () => {
  it("adds chapters from the directory and sends them with the event", async () => {
    const { container } = page();
    tap("Chapter meeting");
    tap("Co-host");
    const search = await screen.findByLabelText("Co-host chapter");
    await waitFor(() => expect((search as HTMLInputElement).disabled).toBe(false));
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: "phi" } });
    fireEvent.mouseDown(screen.getByRole("button", { name: "Alpha Phi, State" }));
    fireEvent.focus(screen.getByLabelText("Add another chapter"));
    expect(screen.queryByRole("button", { name: "Alpha Phi, State" })).toBeNull();
    fireEvent.mouseDown(screen.getByRole("button", { name: "Chi Omega" }));
    expect((await axe.run(container, { rules: { "color-contrast": { enabled: false } } })).violations.map((v) => v.id)).toEqual([]);
    tap("Remove Chi Omega");
    tap("Publish event");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body.coHostOrgIds).toEqual([PHI]);
  });

  it("sends nothing about co-hosts when none is picked", async () => {
    await publishMeeting();
    expect("coHostOrgIds" in sent[0].body).toBe(false);
  });

  it("isn't offered with shared events off, and publishing still works", async () => {
    page(false);
    expect(screen.queryByRole("button", { name: "Co-host" })).toBeNull();
    tap("Chapter meeting");
    tap("Publish event");
    expect(await screen.findByRole("button", { name: /Copy link/ })).toBeTruthy();
    expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining("/api/interchapter"));
  });

  it("says when the chapters don't load, and tries again", async () => {
    chapters = () => new Response("{}", { status: 500 });
    page();
    tap("Co-host");
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn't load the chapters.");
    chapters = () => Response.json([{ id: PHI, name: "Alpha Phi" }]);
    tap("Try again");
    await waitFor(() => expect((screen.getByLabelText("Co-host chapter") as HTMLInputElement).disabled).toBe(false));
  });
});

describe("checking co-hosts on the server", () => {
  let host: { type: string; on: boolean; platform: boolean; failing?: string };
  beforeEach(() => { host = { type: "fraternity", on: true, platform: true }; });
  const service = (rows: Array<{ id: string; name: string }>, error: unknown = null) => ({
    from: (table: string) => {
      const one = table === "platform_settings" ? { value: { interchapter: host.platform } } : { type: host.type, settings: { platform_modules: { interchapter: host.on } } };
      const query = {
        select: () => query, in: () => query, eq: () => query,
        maybeSingle: async () => {
          const failed = error ?? (table === host.failing ? { code: "x" } : null);
          return { data: failed ? null : one, error: failed };
        },
        then: (done: (r: unknown) => unknown) => Promise.resolve({ data: error ? null : rows, error }).then(done),
      };
      return query;
    },
  }) as unknown as SupabaseClient;
  const phi = [{ id: PHI, name: "Alpha Phi" }];
  const read = (value: unknown, rows = phi, error: unknown = null) => readCoHosts(async () => service(rows, error), ORG, value);

  it("takes listed chapters once each, and nothing when none is sent", async () => {
    expect(await read([PHI, PHI])).toEqual({ ok: true, ids: [PHI] });
    expect(await read(undefined)).toEqual({ ok: true, ids: [] });
    expect(await read([])).toEqual({ ok: true, ids: [] });
  });

  it.each([
    ["something that isn't a list of ids", "phi", 400],
    ["more than five", Array.from({ length: 6 }, (_, i) => `4444444${i}-4444-4444-8444-444444444444`), 400],
    ["your own chapter", [ORG], 400],
    ["a chapter that isn't listed", [PHI, CHI], 400],
  ])("refuses %s", async (_what, value, status) => {
    expect(await read(value)).toMatchObject({ ok: false, status });
  });

  it.each([
    ["a chapter with shared events off", { on: false }],
    ["shared events off for everyone", { platform: false }],
    ["a team", { type: "club_sports" }],
  ])("refuses a co-host from %s, and lets the event through without one", async (_who, change) => {
    Object.assign(host, change);
    expect(await read([PHI])).toMatchObject({ ok: false, status: 403 });
    expect(await read(undefined)).toEqual({ ok: true, ids: [] });
    expect(await read([])).toEqual({ ok: true, ids: [] });
  });

  it.each(["platform_settings", "organizations"])("refuses a co-host when %s can't be read, though the chapter has shared events on, and lets the event through without one", async (failing) => {
    host.failing = failing;
    expect(await read([PHI])).toMatchObject({ ok: false, status: 503 });
    expect(await coHostsOn(service(phi), ORG)).toBeNull();
    expect(await read(undefined)).toEqual({ ok: true, ids: [] });
  });

  it("doesn't save a co-host it couldn't check", async () => {
    expect(await read([PHI], phi, { code: "x" })).toMatchObject({ ok: false, status: 503 });
  });

  it("names them in the order picked, and compares them in any order", async () => {
    expect(await coHostsOf(service([...phi, { id: CHI, name: "Chi Omega" }]), [CHI, PHI, "gone"])).toEqual([{ id: CHI, name: "Chi Omega" }, { id: PHI, name: "Alpha Phi" }]);
    expect(sameCoHosts([PHI, CHI], [CHI, PHI])).toBe(true);
    expect(sameCoHosts([], undefined)).toBe(true);
    expect(sameCoHosts([PHI], null)).toBe(false);
  });
});
