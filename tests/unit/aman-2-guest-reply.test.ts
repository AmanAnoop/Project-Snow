import { beforeEach, describe, expect, it, vi } from "vitest";

const EVENT = "11111111-1111-4111-8111-111111111111";
const ORG = "22222222-2222-4222-8222-222222222222";
const KEY = "33333333-3333-4333-8333-333333333333";
const REPLY = "44444444-4444-4444-8444-444444444444";

const state = {
  view: null as Record<string, unknown> | null,
  submit: { data: { status: "going", name: "Sam", let_in: false } as unknown, error: null as null | { code: string } },
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  switchOn: true,
  user: { id: "social" } as { id: string } | null,
  allowed: true,
  event: { id: EVENT, org_id: ORG, guest_link_replies: true } as Record<string, unknown> | null,
  replies: [] as Array<Record<string, unknown>>,
  updates: [] as Array<{ table: string; patch: Record<string, unknown> }>,
  updated: { id: REPLY, let_in: true, guest_link_replies: false } as Record<string, unknown> | null,
};

function table(name: string) {
  let patch: Record<string, unknown> | null = null;
  const q = {
    select: () => q, eq: () => q, order: () => q,
    update: (p: Record<string, unknown>) => { patch = p; state.updates.push({ table: name, patch: p }); return q; },
    maybeSingle: async () => {
      if (name === "platform_settings") return { data: { value: { fast_events: state.switchOn } }, error: null };
      if (name === "organizations") return { data: { settings: { platform_modules: { fast_events: true } } }, error: null };
      if (name === "events" && !patch) return { data: state.event, error: null };
      return { data: state.updated, error: null };
    },
    then: (done: (v: unknown) => unknown) => Promise.resolve({ data: name === "event_guest_replies" ? state.replies : null, error: null }).then(done),
  };
  return q;
}
const client = {
  auth: { getUser: async () => ({ data: { user: state.user } }) },
  rpc: async (fn: string, args: Record<string, unknown>) => {
    state.rpcCalls.push({ fn, args });
    if (fn === "has_permission") return { data: state.allowed, error: null };
    if (fn === "guest_reply_view") return { data: state.view, error: null };
    if (fn === "submit_guest_reply") return state.submit;
    return { data: null, error: null };
  },
  from: table,
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client, createServiceClient: async () => client }));

const guest = await import("@/app/api/events/guest-reply/route");
const officer = await import("@/app/api/events/[id]/guests/route");

const view = (over: Record<string, unknown> = {}) => ({
  id: EVENT, org_id: ORG, title: "Open dinner", starts_at: "2027-01-16T01:00:00Z", ends_at: null, org_name: "Alpha Beta",
  open: true, invite_only: false, location: "The house", address: "12 Elm St", reply: null, ...over,
});
let ip = 0;
const req = (url: string, init?: RequestInit) => new Request(url, { ...init, headers: { "x-forwarded-for": `10.0.0.${++ip % 250}`, "content-type": "application/json", ...(init?.headers ?? {}) } });

beforeEach(() => {
  Object.assign(state, {
    view: view(), submit: { data: { status: "going", name: "Sam", let_in: false }, error: null }, rpcCalls: [], switchOn: true,
    user: { id: "social" }, allowed: true, event: { id: EVENT, org_id: ORG, guest_link_replies: true }, replies: [], updates: [],
    updated: { id: REPLY, let_in: true, guest_link_replies: false },
  });
});

describe("a guest replying by link", () => {
  it("an invite-only event shows no place or address before the guest is let in", async () => {
    state.view = view({ invite_only: true, location: null, address: null });
    const body = await (await guest.GET(req(`http://x/api/events/guest-reply?event_id=${EVENT}&key=${KEY}`))).json();
    expect(body).toMatchObject({ inviteOnly: true, location: null, address: null });
  });

  it("sees the event without the chapter's id", async () => {
    const res = await guest.GET(req(`http://x/api/events/guest-reply?event_id=${EVENT}&key=${KEY}`));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ title: "Open dinner", orgName: "Alpha Beta", inviteOnly: false, location: "The house" });
    expect(JSON.stringify(body)).not.toContain(ORG);
  });

  it("replies in one step, and the saved reply comes back", async () => {
    state.view = view({ reply: { name: "Sam", status: "going", let_in: false } });
    const res = await guest.POST(req("http://x/api/events/guest-reply", { method: "POST", body: JSON.stringify({ eventId: EVENT, replyKey: KEY, name: " Sam ", status: "going" }) }));
    expect(res.status).toBe(200);
    expect((await res.json()).reply).toEqual({ name: "Sam", status: "going", letIn: false });
    expect(state.rpcCalls.find((c) => c.fn === "submit_guest_reply")?.args).toEqual({ p_event_id: EVENT, p_reply_key: KEY, p_name: "Sam", p_status: "going" });
  });

  it("finds nothing when the event takes no link replies, or the switch is off", async () => {
    state.view = null;
    expect((await guest.GET(req(`http://x/api/events/guest-reply?event_id=${EVENT}`))).status).toBe(404);
    state.view = view();
    state.switchOn = false;
    expect((await guest.GET(req(`http://x/api/events/guest-reply?event_id=${EVENT}`))).status).toBe(404);
    const res = await guest.POST(req("http://x/api/events/guest-reply", { method: "POST", body: JSON.stringify({ eventId: EVENT, replyKey: KEY, name: "Sam", status: "going" }) }));
    expect(res.status).toBe(404);
    expect(state.rpcCalls.some((c) => c.fn === "submit_guest_reply")).toBe(false);
  });

  it("says when replies are closed, or the reply link belongs to another event", async () => {
    state.submit = { data: null, error: null };
    const send = () => guest.POST(req("http://x/api/events/guest-reply", { method: "POST", body: JSON.stringify({ eventId: EVENT, replyKey: KEY, name: "Sam", status: "maybe" }) }));
    let res = await send();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("Replies for this event are closed.");
    state.submit = { data: null, error: { code: "23505" } };
    res = await send();
    expect(res.status).toBe(409);
  });

  it("needs a name and one of the three answers", async () => {
    for (const bad of [{ name: "  " }, { status: "yes" }, { replyKey: "x" }]) {
      const res = await guest.POST(req("http://x/api/events/guest-reply", { method: "POST", body: JSON.stringify({ eventId: EVENT, replyKey: KEY, name: "Sam", status: "going", ...bad }) }));
      expect(res.status).toBe(400);
    }
  });
});

describe("officers and guest replies", () => {
  const get = () => officer.GET(new Request(`http://x/api/events/${EVENT}/guests`), { params: Promise.resolve({ id: EVENT }) });
  const patch = (body: unknown) => officer.PATCH(new Request(`http://x/api/events/${EVENT}/guests`, { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id: EVENT }) });

  it("lists replies for an officer who manages events", async () => {
    state.replies = [{ id: REPLY, name: "Sam", status: "going", let_in: false }];
    const body = await (await get()).json();
    expect(body).toEqual({ enabled: true, open: true, replies: state.replies });
  });

  it("lets a guest in, and turns link replies off", async () => {
    expect(await (await patch({ replyId: REPLY, letIn: true })).json()).toEqual({ id: REPLY, letIn: true });
    expect(state.updates.at(-1)).toEqual({ table: "event_guest_replies", patch: { let_in: true } });
    expect(await (await patch({ open: false })).json()).toEqual({ open: false });
    expect(state.updates.at(-1)).toEqual({ table: "events", patch: { guest_link_replies: false } });
  });

  it("refuses someone who can't manage events (member, suspended officer, other chapter) and a signed-out person", async () => {
    state.allowed = false;
    expect((await get()).status).toBe(403);
    expect((await patch({ open: true })).status).toBe(403);
    expect(state.updates).toEqual([]);
    state.user = null;
    expect((await get()).status).toBe(401);
  });

  it("shows nothing with the switch off and refuses changes", async () => {
    state.switchOn = false;
    expect(await (await get()).json()).toEqual({ enabled: false });
    expect((await patch({ open: true })).status).toBe(403);
    expect(state.updates).toEqual([]);
  });

  it("finds no event it can't see, and refuses a bad change", async () => {
    expect((await patch({ open: "yes" })).status).toBe(400);
    state.event = null;
    expect((await get()).status).toBe(404);
  });
});
