// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import axe from "axe-core";
import { AddMemberSheet } from "@/components/members/add-member-sheet";
import { MessageChapterSheet, type ChapterAudience } from "@/components/comms/message-chapter-sheet";

const ORG = "11111111-1111-4111-8111-111111111111";
let now = 1_000_000;
/** Time passes between taps, so the sheet's double-tap guard doesn't swallow them. */
const wait = (ms = 1000) => { now += ms; };
let posts: Array<{ url: string; body: Record<string, unknown> }>;
let reply: () => Response | Promise<Response>;

beforeEach(() => {
  now = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  posts = [];
  reply = () => new Response(JSON.stringify({ success: true, message: "Invited 1 member." }), { status: 200 });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    posts.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
    return reply();
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const tap = (name: string) => { fireEvent.click(screen.getByRole("button", { name })); wait(); };
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

function AddHarness({ canText = false, role = "general_member" as const, onInvited = vi.fn() }) {
  const [open, setOpen] = useState(true);
  return open
    ? <AddMemberSheet open onClose={() => setOpen(false)} orgId={ORG} role={role} canText={canText} onInvited={onInvited} />
    : <p>closed</p>;
}

const audience: ChapterAudience = {
  count: 4,
  faces: [
    { id: "a", name: "Alex Kim", avatarUrl: null },
    { id: "b", name: "Blake Ray", avatarUrl: null },
  ],
  notJoined: 2,
};

function MessageHarness({ onPosted = vi.fn(), who = audience as ChapterAudience | null }) {
  const [open, setOpen] = useState(true);
  return open
    ? <MessageChapterSheet open onClose={() => setOpen(false)} orgId={ORG} audience={who} onPosted={onPosted} />
    : <p>closed</p>;
}

describe("Add a member in one sheet (#280)", () => {
  it("starts in the email field and asks only for the email when texting isn't set up", async () => {
    render(<AddHarness />);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Email")));
    expect(screen.queryByLabelText("Phone (optional)")).toBeNull();
    expect(screen.getByText("1 of 2")).toBeTruthy();
  });

  it("says what's wrong with an email in plain words and stays put", () => {
    render(<AddHarness />);
    type("Email", "alex@school");
    tap("Next");
    expect(screen.getByRole("alert").textContent).toBe("Enter an email like name@school.edu.");
    expect(screen.getByLabelText("Email")).toBeTruthy();
  });

  it("shows who gets the invite before it goes, then sends it as a member", async () => {
    const onInvited = vi.fn();
    render(<AddHarness onInvited={onInvited} />);
    type("Email", " Alex@School.edu ");
    tap("Next");
    expect(screen.getByText("Send the invite?")).toBeTruthy();
    expect(screen.getByText("alex@school.edu")).toBeTruthy();
    expect(screen.getByText(/They join as a member\. To give someone a seat, invite them from Settings\./)).toBeTruthy();
    expect(posts).toHaveLength(0);
    tap("Send invite");
    await waitFor(() => expect(screen.getByText("closed")).toBeTruthy());
    expect(posts).toEqual([{ url: "/api/members/invite", body: { orgId: ORG, email: "alex@school.edu", role: "general_member", sendSms: false } }]);
    expect(onInvited).toHaveBeenCalledWith("Invited 1 member.");
  });

  it("texts the link too only when a phone is given and texting is set up", async () => {
    render(<AddHarness canText />);
    type("Email", "alex@school.edu");
    type("Phone (optional)", "555 010 2000");
    tap("Next");
    expect(screen.getByText("Text to 555 010 2000")).toBeTruthy();
    expect(screen.getByText(/an email and a text with a link/)).toBeTruthy();
    tap("Send invite");
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toMatchObject({ phone: "555 010 2000", sendSms: true });
  });

  it("says a player on a team, and sends the player role", async () => {
    render(<AddHarness role={"player" as never} />);
    expect(screen.getByRole("dialog", { name: "Add a player" })).toBeTruthy();
    type("Email", "sam@school.edu");
    tap("Next");
    expect(screen.getByText(/They join as a player\./)).toBeTruthy();
    tap("Send invite");
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body.role).toBe("player");
  });

  it("stays open and says so when the email is already on the roster", async () => {
    reply = () => new Response(JSON.stringify({ success: false, message: "Could not send invites." }), { status: 200 });
    const onInvited = vi.fn();
    render(<AddHarness onInvited={onInvited} />);
    type("Email", "alex@school.edu");
    tap("Next");
    tap("Send invite");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("That email is already on the roster, so no invite was sent."));
    expect(onInvited).not.toHaveBeenCalled();
  });

  it("says why when the roster couldn't take them, rather than blaming the email", async () => {
    reply = () => new Response(JSON.stringify({ success: false, results: [{ error: "Could not add this person to the roster" }] }), { status: 200 });
    render(<AddHarness />);
    type("Email", "alex@school.edu");
    tap("Next");
    tap("Send invite");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Could not add this person to the roster. No invite was sent."));
  });

  it("shows the server's reason when it refuses", async () => {
    reply = () => new Response(JSON.stringify({ error: "Only officers who manage the roster can invite members" }), { status: 403 });
    render(<AddHarness />);
    type("Email", "alex@school.edu");
    tap("Next");
    tap("Send invite");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Only officers who manage the roster can invite members"));
  });

  it("has no accessibility problems on either step", async () => {
    render(<AddHarness />);
    expect((await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);
    type("Email", "alex@school.edu");
    tap("Next");
    expect((await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);
  });
});

describe("Message the chapter in one sheet (#280)", () => {
  it("asks what to say, then shows who will see it as faces with the final count", () => {
    render(<MessageHarness />);
    tap("Next");
    expect(screen.getByRole("alert").textContent).toBe("Add a short title.");
    type("Title", "Meeting moved");
    tap("Next");
    expect(screen.getByRole("alert").textContent).toBe("Write the message.");
    type("Message", "Chapter meeting is at 8 tonight.");
    tap("Next");
    expect(screen.getByText("Everyone in the chapter will see it")).toBeTruthy();
    expect(screen.getByText("4 people")).toBeTruthy();
    expect(screen.getByLabelText("Alex Kim")).toBeTruthy();
    expect(screen.getByText(/2 people on the roster haven't signed up yet, so they won't see it\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Post to 4 people" })).toBeTruthy();
    expect(posts).toHaveLength(0);
  });

  it("posts to everyone and closes once it's saved", async () => {
    reply = () => new Response(JSON.stringify({ id: "a1" }), { status: 201 });
    const onPosted = vi.fn();
    render(<MessageHarness onPosted={onPosted} />);
    type("Title", " Meeting moved ");
    type("Message", " At 8. ");
    tap("Next");
    tap("Post to 4 people");
    await waitFor(() => expect(screen.getByText("closed")).toBeTruthy());
    expect(posts).toEqual([{ url: "/api/comms/announcements", body: { orgId: ORG, title: "Meeting moved", body: "At 8.", audience: "all", pinned: false } }]);
    expect(onPosted).toHaveBeenCalledTimes(1);
  });

  it("can pin it to the top", async () => {
    reply = () => new Response(JSON.stringify({ id: "a1" }), { status: 201 });
    render(<MessageHarness />);
    type("Title", "Formal");
    type("Message", "Tickets are out.");
    fireEvent.click(screen.getByLabelText("Pin it to the top"));
    tap("Next");
    tap("Post to 4 people");
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body.pinned).toBe(true);
  });

  it("shows the real total next to the faces, not just the faces it was sent", () => {
    render(<MessageHarness who={{ count: 40, faces: audience.faces, notJoined: 0 }} />);
    type("Title", "Hi");
    type("Message", "Hello");
    tap("Next");
    expect(screen.getByText("+38")).toBeTruthy();
    expect(screen.getByText("40 people")).toBeTruthy();
  });

  it("won't post when nobody else would see it", () => {
    render(<MessageHarness who={{ count: 0, faces: [], notJoined: 3 }} />);
    type("Title", "Hi");
    type("Message", "Hello");
    tap("Next");
    tap("Post to 0 people");
    expect(screen.getByRole("alert").textContent).toMatch(/nobody would see it/);
    expect(posts).toHaveLength(0);
  });


  it("doesn't say posted when the connection drops, and says to check first", async () => {
    reply = () => { throw new TypeError("Failed to fetch"); };
    const onPosted = vi.fn();
    render(<MessageHarness onPosted={onPosted} />);
    type("Title", "Meeting moved");
    type("Message", "At 8.");
    tap("Next");
    tap("Post to 4 people");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Check Announcements before posting again/));
    expect(onPosted).not.toHaveBeenCalled();
  });

  it("says one person, not one people", () => {
    render(<MessageHarness who={{ count: 1, faces: [{ id: "a", name: "Alex Kim", avatarUrl: null }], notJoined: 0 }} />);
    type("Title", "Hi");
    type("Message", "Hello");
    tap("Next");
    expect(screen.getByRole("button", { name: "Post to 1 person" })).toBeTruthy();
    expect(screen.queryByText(/haven't signed up/)).toBeNull();
  });

  it("has no accessibility problems on either step", async () => {
    render(<MessageHarness />);
    expect((await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);
    type("Title", "Hi");
    type("Message", "Hello");
    tap("Next");
    expect((await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);
  });
});

describe("whether a page offers the sheets (#280)", () => {
  it("keeps the usual forms while the switch is off or the check fails", async () => {
    const { renderHook } = await import("@testing-library/react");
    const { useQuickSheets } = await import("@/hooks/use-quick-sheets");
    reply = () => new Response(JSON.stringify({ error: "off" }), { status: 404 });
    const off = renderHook(() => useQuickSheets(ORG));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(off.result.current.access).toBeNull();
    reply = () => { throw new TypeError("Failed to fetch"); };
    const failed = renderHook(() => useQuickSheets(ORG));
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(failed.result.current.access).toBeNull();
  });

  it("offers them when the chapter has the switch, and keeps the last count if a recount fails", async () => {
    const { act, renderHook } = await import("@testing-library/react");
    const { useQuickSheets } = await import("@/hooks/use-quick-sheets");
    reply = () => new Response(JSON.stringify({ canInvite: true, canPost: true, audience }), { status: 200 });
    const on = renderHook(() => useQuickSheets(ORG));
    await waitFor(() => expect(on.result.current.access?.audience?.count).toBe(4));
    reply = () => new Response("{}", { status: 503 });
    await act(() => on.result.current.refresh());
    expect(on.result.current.access?.audience?.count).toBe(4);
  });
});
