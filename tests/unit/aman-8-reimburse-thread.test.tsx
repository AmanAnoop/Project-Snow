// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";

let db: FakeDb;
const reply = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ ...fakeClient(db, "user"), rpc: reply }),
  createServiceClient: async () => fakeClient(db, "service"),
}));
import { GET, POST } from "@/app/api/reimbursements/messages/route";
import { ReimbursementThread } from "@/components/reimbursements/reimbursement-thread";

const ORG = "11111111-1111-4111-8111-111111111111";
const REQUEST = "22222222-2222-4222-8222-222222222222";
const KEY = "33333333-3333-4333-8333-333333333333";
const asked = { id: "q", reimbursement_id: REQUEST, body: "Which store?", created_at: "2027-01-02T10:00:00Z", from_requester: false, author_id: "t1" };

beforeEach(() => {
  db = createFakeDb();
  reply.mockReset().mockResolvedValue({ data: { status: "submitted", created: true }, error: null });
  db.tables.org_members = [{ org_id: ORG, user_id: "u1", role: "general_member", status: "active", organizations: { settings: {} } }];
  db.tables.reimbursements = [{ id: REQUEST, org_id: ORG, submitted_by: "u1" }];
  db.tables.reimbursement_messages = [asked];
  db.tables.profiles = [{ id: "t1", full_name: "Terry" }];
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("the thread route", () => {
  const get = () => GET(new Request(`https://t.test/api/reimbursements/messages?id=${REQUEST}`));
  const post = (fields: object = {}) => POST(new Request("https://t.test/api/reimbursements/messages", {
    method: "POST", body: JSON.stringify({ id: REQUEST, message: " Target ", client_key: KEY, ...fields }),
  }));

  it("gives the questions with names, and says which are yours", async () => {
    db.tables.reimbursement_messages.push({ ...asked, id: "a", body: "Target", from_requester: true, author_id: "u1" });
    const { messages } = await (await get()).json();
    expect(messages.map((m: { name: string | null; mine: boolean }) => [m.name, m.mine])).toEqual([["Terry", false], [null, true]]);
    expect(JSON.stringify(messages)).not.toContain("t1");
  });

  it("answers through the database, with the key, and logs it once", async () => {
    expect((await post()).status).toBe(201);
    expect(reply).toHaveBeenCalledWith("reply_to_reimbursement", { p_id: REQUEST, p_body: "Target", p_client_key: KEY });
    reply.mockResolvedValue({ data: { status: "submitted", created: false }, error: null });
    expect((await post()).status).toBe(200);
    expect(writesTo(db, "audit_logs")).toHaveLength(1);
  });

  it("passes on the database's reason, and hides its own words", async () => {
    reply.mockResolvedValue({ data: null, error: { code: "P0001", message: "This request can no longer be changed." } });
    expect(await (await post()).json()).toEqual({ error: "This request can no longer be changed." });
    reply.mockResolvedValue({ data: null, error: { code: "XX000", message: "relation broke" } });
    expect(await (await post()).json()).toEqual({ error: "The answer wasn't sent. Try again." });
  });

  it("says when an earlier, different answer had got through, and logs nothing", async () => {
    reply.mockResolvedValue({ data: { status: "submitted", created: false, edited: true }, error: null });
    const res = await post();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ alreadySent: true });
    expect(writesTo(db, "audit_logs")).toEqual([]);
  });

  it.each([
    ["an empty answer", { message: "  " }, 400],
    ["no key", { client_key: undefined }, 400],
    ["a request they can't see", { id: "44444444-4444-4444-8444-444444444444" }, 404],
  ])("refuses %s", async (_what, fields, status) => {
    expect((await post(fields)).status).toBe(status);
    expect(reply).not.toHaveBeenCalled();
  });

  it.each(["suspended", "removed", "pending_invite"])("refuses a %s person", async (status) => {
    db.tables.org_members[0].status = status;
    expect((await get()).status).toBe(403);
    expect((await post()).status).toBe(403);
    expect(reply).not.toHaveBeenCalled();
  });
});

describe("the thread on a request", () => {
  const question = { id: "q", body: "Which store?", created_at: "2027-01-02T10:00:00Z", from_requester: false, mine: false, name: "Terry" };
  let thread: unknown[];
  let posts: Array<Record<string, unknown>>;
  let answerWith: () => Promise<Response>;
  beforeEach(() => {
    thread = [question];
    posts = [];
    answerWith = async () => Response.json({ status: "submitted" }, { status: 201 });
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ messages: thread });
      posts.push(JSON.parse(String(init.body)));
      return answerWith();
    }));
  });
  const show = (props: Partial<Parameters<typeof ReimbursementThread>[0]> = {}) =>
    render(<ReimbursementThread requestId={REQUEST} status="needs_info" isRequester onAnswered={vi.fn()} {...props} />);

  it("lets the requester answer, and says it goes back for approval", async () => {
    const onAnswered = vi.fn();
    const { container } = show({ onAnswered });
    expect(await screen.findByText("Which store?")).toBeTruthy();
    expect(screen.getByText(/Terry asked/)).toBeTruthy();
    expect(screen.getByText("This sends your request back for approval.")).toBeTruthy();
    expect((await axe.run(container, { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    expect(screen.getByRole("alert").textContent).toBe("Write your answer first.");
    fireEvent.change(screen.getByLabelText("Your answer"), { target: { value: "Target" } });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(onAnswered).toHaveBeenCalled());
    expect(posts).toEqual([{ id: REQUEST, message: "Target", client_key: expect.any(String) }]);
  });

  it("keeps the answer and its key when the connection drops", async () => {
    answerWith = async () => { throw new TypeError("offline"); };
    show();
    fireEvent.change(await screen.findByLabelText("Your answer"), { target: { value: "Target" } });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    expect((await screen.findByRole("alert")).textContent).toContain("it's only saved once");
    answerWith = async () => Response.json({ status: "submitted" });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]).toEqual(posts[0]);
  });

  it("keeps an edited answer when the first one had got through, and sends it as its own", async () => {
    const onAnswered = vi.fn();
    answerWith = async () => { throw new TypeError("lost"); };
    show({ onAnswered });
    fireEvent.change(await screen.findByLabelText("Your answer"), { target: { value: "Target" } });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    await screen.findByRole("alert");
    // The first try was saved, and they add a word before trying again.
    thread = [question, { ...question, id: "a", body: "Target", from_requester: true, mine: true }];
    answerWith = async () => Response.json({ error: "Your first answer was already sent.", alreadySent: true }, { status: 409 });
    fireEvent.change(screen.getByLabelText("Your answer"), { target: { value: "Target, downtown" } });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Your first answer was already sent."));
    expect(await screen.findByText("Target")).toBeTruthy();
    expect((screen.getByLabelText("Your answer") as HTMLTextAreaElement).value).toBe("Target, downtown");
    expect(onAnswered).toHaveBeenLastCalledWith(false);
    answerWith = async () => Response.json({ status: "submitted" }, { status: 201 });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(onAnswered).toHaveBeenLastCalledWith(true));
    expect(posts.map((p) => p.message)).toEqual(["Target", "Target, downtown", "Target, downtown"]);
    expect(posts[1].client_key).toBe(posts[0].client_key);
    expect(posts[2].client_key).not.toBe(posts[0].client_key);
  });

  it("holds the draft still while it is being sent, and keeps anything newer", async () => {
    let finish: (r: Response) => void = () => {};
    answerWith = () => new Promise((resolve) => { finish = resolve; });
    show();
    const box = (await screen.findByLabelText("Your answer")) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Target" } });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(box.readOnly).toBe(true));
    fireEvent.change(box, { target: { value: "Target and more" } });
    finish(Response.json({ status: "submitted" }, { status: 201 }));
    await waitFor(() => expect(box.readOnly).toBe(false));
    expect(box.value).toBe("Target and more");
  });

  it("lets an officer read it, not answer for the member", async () => {
    show({ isRequester: false });
    expect(await screen.findByText("Which store?")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("closes the answer box once it's paid, and shows nothing when nobody asked", async () => {
    show({ status: "paid" });
    expect(await screen.findByText("Which store?")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    cleanup();
    thread = [];
    const { container } = show();
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(container.textContent).toBe("");
  });

  it("says when it couldn't load, and tries again", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response("{}", { status: 500 }));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Which store?")).toBeTruthy();
  });
});
