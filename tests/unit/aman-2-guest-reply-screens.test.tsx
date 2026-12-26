// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventGuestReplies } from "@/components/events/event-guest-replies";
import { GuestReplyForm } from "@/components/events/guest-reply-form";

const EVENT = "11111111-1111-4111-8111-111111111111";
type Call = { url: string; method: string; body: Record<string, unknown> | null };
let calls: Call[] = [];
let respond: (call: Call) => { status: number; body: unknown };

beforeEach(() => {
  calls = [];
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(call);
    const r = respond(call);
    return { ok: r.status < 300, status: r.status, json: async () => r.body };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const view = (over: Record<string, unknown> = {}) => ({
  id: EVENT, title: "Open dinner", startsAt: "2027-01-16T01:00:00Z", endsAt: null, orgName: "Alpha Beta",
  open: true, inviteOnly: true, location: null, address: null, reply: null, ...over,
});

describe("the guest's reply form", () => {
  it("replies in one tap after a name, and says saved only once the server has it", async () => {
    let release: () => void = () => {};
    respond = (c) => (c.method === "GET" ? { status: 200, body: view() } : { status: 200, body: view({ reply: { name: "Sam", status: "going", letIn: false } }) });
    render(<GuestReplyForm eventId={EVENT} timeZone="America/Chicago" />);
    await screen.findByRole("heading", { name: "Are you coming?" });
    fireEvent.click(screen.getByRole("button", { name: "Going" }));
    expect(screen.getByRole("alert").textContent).toBe("Add your name first.");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Sam" } });
    const gate = new Promise<void>((r) => { release = r; });
    const original = respond;
    respond = (c) => original(c);
    vi.mocked(fetch).mockImplementationOnce(async (url, init) => {
      await gate;
      calls.push({ url: String(url), method: "POST", body: JSON.parse(String(init?.body)) });
      return { ok: true, status: 200, json: async () => view({ reply: { name: "Sam", status: "going", letIn: false } }) } as Response;
    });
    fireEvent.click(screen.getByRole("button", { name: "Going" }));
    expect(screen.queryByText(/^Saved/)).toBeNull();
    await act(async () => { release(); });
    expect(await screen.findByRole("heading", { name: "You said: Going" })).toBeTruthy();
    expect(screen.getByText("Saved. Come back to this page after the host lets you in to see where it is.")).toBeTruthy();
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({ eventId: EVENT, name: "Sam", status: "going" });
    // The same phone keeps the same key, so it can change its answer.
    expect(post.body?.replyKey).toBe(localStorage.getItem(`touse-guest-reply:${EVENT}`));
  });

  it("shows the address only once the guest is let in", async () => {
    respond = () => ({ status: 200, body: view({ address: "12 Elm St", reply: { name: "Sam", status: "going", letIn: true } }) });
    render(<GuestReplyForm eventId={EVENT} timeZone="America/Chicago" />);
    expect(await screen.findByText("You're on the list for Fri, Jan 15, 7 PM. The address is 12 Elm St.")).toBeTruthy();
  });

  it("on a public event, says the host has the answer and promises no hidden address", async () => {
    respond = () => ({ status: 200, body: view({ inviteOnly: false, location: "The house", address: "12 Elm St", reply: { name: "Sam", status: "maybe", letIn: false } }) });
    render(<GuestReplyForm eventId={EVENT} timeZone="America/Chicago" />);
    expect(await screen.findByText("Saved. The host can see your answer.")).toBeTruthy();
  });

  it("a guest let in who then can't go is not told they're on the list", async () => {
    respond = () => ({ status: 200, body: view({ address: "12 Elm St", reply: { name: "Sam", status: "declined", letIn: true } }) });
    render(<GuestReplyForm eventId={EVENT} timeZone="America/Chicago" />);
    await screen.findByRole("heading", { name: "You said: Can't go" });
    expect(screen.queryByText(/on the list/)).toBeNull();
  });

  it("shows nothing for an event that takes no link replies, and says when replies are closed", async () => {
    respond = () => ({ status: 404, body: { error: "This event isn't taking replies by link." } });
    const { container } = render(<GuestReplyForm eventId={EVENT} timeZone="America/Chicago" />);
    await waitFor(() => expect(container.textContent).toBe(""));
    cleanup();
    respond = () => ({ status: 200, body: view({ open: false }) });
    render(<GuestReplyForm eventId={EVENT} timeZone="America/Chicago" />);
    expect(await screen.findByText("Replies for this event are closed.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Going" })).toBeNull();
  });

  it("shows the server's plain reason, never a raw error", async () => {
    respond = (c) => (c.method === "GET" ? { status: 200, body: view() } : { status: 500, body: { error: "relation x does not exist" } });
    render(<GuestReplyForm eventId={EVENT} timeZone="America/Chicago" />);
    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Sam" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Maybe" })); });
    expect(screen.getByRole("alert").textContent).toBe("That didn't save. Try again.");
  });
});

describe("the officer's guest list", () => {
  it("shows nothing when the chapter doesn't have the feature", async () => {
    respond = () => ({ status: 200, body: { enabled: false } });
    const { container } = render(<EventGuestReplies eventId={EVENT} inviteOnly />);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(container.textContent).toBe("");
  });

  it("turns link replies on and lets a guest in", async () => {
    let open = false;
    let letIn = false;
    respond = (c) => {
      if (c.method === "GET") return { status: 200, body: { enabled: true, open, replies: [{ id: "r1", name: "Sam Guest", status: "going", let_in: letIn }] } };
      if ("open" in (c.body ?? {})) { open = Boolean(c.body?.open); return { status: 200, body: { open } }; }
      letIn = Boolean(c.body?.letIn);
      return { status: 200, body: { id: "r1", letIn } };
    };
    render(<EventGuestReplies eventId={EVENT} inviteOnly />);
    const toggle = await screen.findByRole("checkbox", { name: "Guests can reply by link" });
    await act(async () => { fireEvent.click(toggle); });
    expect(calls.at(-1)).toMatchObject({ method: "PATCH", body: { open: true } });
    expect(screen.getByRole("button", { name: "Copy guest link" })).toBeTruthy();
    expect(screen.getByText(/They see where it is only after you let them in/)).toBeTruthy();
    expect(screen.getByText("1 waiting to be let in")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Let Sam Guest in" })); });
    expect(calls.at(-1)).toMatchObject({ method: "PATCH", body: { replyId: "r1", letIn: true } });
    expect(screen.getByText("On the list")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Take Sam Guest off the list" })).toBeTruthy();
  });

  it("offers Try again when the list didn't load", async () => {
    respond = () => ({ status: 500, body: {} });
    render(<EventGuestReplies eventId={EVENT} inviteOnly />);
    expect(await screen.findByText("Guest replies didn't load.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
