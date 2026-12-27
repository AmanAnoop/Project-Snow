// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MyTodos } from "@/components/dashboard/my-todos";
import { getMemberTodos, type Todo } from "@/lib/todos";

const { toast } = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("react-hot-toast", () => ({ default: toast }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const task = (n: number): Todo => ({ id: `task:t${n}`, kind: "task", title: `Task ${n}`, href: "/tasks", urgency: "normal" });

describe("the list", () => {
  it("drops a task as soon as it's done, before the server answers", async () => {
    let answer: (r: Response) => void = () => {};
    const fetched = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>((resolve) => { answer = resolve; }));
    vi.stubGlobal("fetch", fetched);
    render(<MyTodos todos={[task(1), task(2)]} />);
    fireEvent.click(screen.getByRole("button", { name: "Mark Task 1 done" }));
    expect(screen.queryByText("Task 1")).toBeNull();
    expect(JSON.parse(String(fetched.mock.calls[0][1].body))).toEqual({ id: "t1", status: "done" });
    answer(Response.json({}));
    await waitFor(() => expect(toast.error).not.toHaveBeenCalled());
    expect(screen.queryByText("Task 1")).toBeNull();
  });
  it("puts it back where it was, with the reason, when that isn't saved", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Only an officer can finish this." }, { status: 403 })));
    render(<MyTodos todos={[task(1), task(2)]} />);
    fireEvent.click(screen.getByRole("button", { name: "Mark Task 1 done" }));
    await screen.findByText("Task 1");
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([expect.stringContaining("Task 1"), expect.stringContaining("Task 2")]);
    expect(toast.error).toHaveBeenCalledWith("Only an officer can finish this.");
  });
  it("shows more a page at a time, and says when everything is done", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
    render(<MyTodos todos={Array.from({ length: 20 }, (_, n) => task(n))} limit={8} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
    fireEvent.click(screen.getByRole("button", { name: "Show 8 more" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(16);
    fireEvent.click(screen.getByRole("button", { name: "Show 4 more" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(20);
    cleanup();
    render(<MyTodos todos={[task(1)]} />);
    fireEvent.click(screen.getByRole("button", { name: "Mark Task 1 done" }));
    expect(await screen.findByText("You're all caught up")).toBeTruthy();
  });
  it("offers done only for tasks", () => {
    render(<MyTodos todos={[{ ...task(1), id: "dues", kind: "dues", title: "Pay dues" }]} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("loading", () => {
  const load = async (over: { rpc?: object } = {}) => {
    const reads: string[] = [];
    const client = {
      rpc: async (fn: string, args: unknown) => { reads.push(`${fn} ${JSON.stringify(args)}`); return over.rpc ?? { data: {
        tasks: [{ id: "t1", title: "Book DJ", due_date: "2026-03-20", status: "todo" }], forms_left: 2, nme: { done: 1, total: 3 },
        rsvps: [{ id: "e1", title: "Mixer", starts_at: "2026-03-12T01:00:00Z" }], event_forms: [{ id: "f1", title: "Waiver", starts_at: "2026-03-14T02:00:00Z" }],
        obligations: [{ id: "o1", description: "Course", due_date: null }], study: { goal: 4, logged: 2.5 } }, error: null }; },
      from: (table: string) => {
        reads.push(table);
        const query: Record<string, unknown> = {};
        for (const name of ["select", "eq", "in", "not", "neq", "gte", "lte", "order", "is"]) query[name] = () => query;
        query.maybeSingle = async () => ({ data: { outstanding: 50, overdue_amount: 0, next_due_date: null }, error: null });
        query.then = (done: (r: unknown) => unknown) => Promise.resolve({ data: [], count: 0, error: null }).then(done);
        return query;
      },
    };
    const todos = await getMemberTodos(client as never, { orgId: "o", memberId: "m", userId: "u", role: "general_member", timeZone: "America/Chicago", now: new Date("2026-03-10T18:00:00Z") });
    return { todos, reads };
  };
  it("asks once for everything about the member, and once for each other module", async () => {
    const { todos, reads } = await load();
    expect(reads.sort()).toEqual(["member_balances", 'my_todos {"p_org_id":"o","p_member_id":"m","p_today":"2026-03-10"}', "reimbursements"]);
    expect(new Set(todos.map((t) => t.id))).toEqual(new Set(["dues", "task:t1", "forms", "rsvp:e1", "event_form:f1", "obligation:o1", "nme", "study_hours"]));
  });
  it("still shows the rest when one read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { todos } = await load({ rpc: { data: null, error: { message: "down" } } });
    expect(todos.map((t) => t.id)).toEqual(["dues"]);
  });
});
