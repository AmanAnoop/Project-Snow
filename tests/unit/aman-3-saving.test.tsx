// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Toaster, toast } from "react-hot-toast";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { AppProviders } from "@/components/providers/app-providers";
import { EmptyState, LoadView, NotSaved, RouteError, SavedMark, undoToast, useSavedValue, useSaveQueue, type SendResult } from "@/components/ui";
import { SaveQueue, shouldWait } from "@/components/ui/save-queue";

const offline: SendResult = { ok: false, status: 0, error: "Couldn't reach the server." };
const refusedResult: SendResult = { ok: false, status: 403, error: "Only door staff can do this." };
const flushAll = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });

beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { cleanup(); act(() => toast.remove()); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("undoToast", () => {
  const show = (undo: () => void | string | Promise<void | string>) => {
    render(<Toaster />);
    act(() => undoToast("Task finished", undo));
  };
  it("undoes once and says so only when it worked", async () => {
    let finish = () => {};
    const undo = vi.fn(() => new Promise<void>((r) => { finish = r; }));
    show(undo);
    const button = screen.getByRole("button", { name: "Undo" });
    fireEvent.click(button); fireEvent.click(button);
    expect(undo).toHaveBeenCalledOnce();
    expect(screen.getByText("Undoing…")).toBeTruthy();
    await act(async () => { finish(); });
    expect(screen.getByText("Undone")).toBeTruthy();
  });
  it.each([
    ["a reason", async () => "Someone already changed it.", "Someone already changed it."],
    ["a crash", async () => { throw new Error('relation "x"'); }, "Couldn't undo that. Check your connection."],
  ])("shows %s and lets the person try again", async (_n, undo, text) => {
    show(undo);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Undo" })); });
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText("Undone")).toBeNull();
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  });
});

function Title({ saved, save }: { saved: string; save: (v: string) => Promise<void | string> }) {
  const title = useSavedValue(saved, save);
  return (
    <>
      <p data-testid="value">{title.value}</p>
      <button onClick={() => title.set("B")}>B</button>
      <button onClick={() => title.set("C")}>C</button>
      <SavedMark state={title.state} error={title.error} onRetry={title.retry} />
    </>
  );
}
const shown = () => screen.getByTestId("value").textContent;

describe("useSavedValue and SavedMark", () => {
  it("changes at once and says Saved only after the server did", async () => {
    let finish = () => {};
    render(<Title saved="A" save={() => new Promise<void>((r) => { finish = r; })} />);
    fireEvent.click(screen.getByText("B"));
    expect(shown()).toBe("B");
    expect(screen.getByRole("status").textContent).toBe("Saving…");
    await act(async () => { finish(); });
    expect(screen.getByRole("status").textContent).toBe("Saved");
  });

  it("goes back, says why, and can try the same change again", async () => {
    const save = vi.fn<(v: string) => Promise<void | string>>().mockResolvedValueOnce("You can't edit this.").mockResolvedValue(undefined);
    render(<Title saved="A" save={save} />);
    await act(async () => { fireEvent.click(screen.getByText("B")); });
    expect(shown()).toBe("A");
    expect(screen.getByRole("status").textContent).toBe("You can't edit this.");
    await act(async () => { fireEvent.click(screen.getByText("Try again")); });
    expect(save.mock.calls.map(([v]) => v)).toEqual(["B", "B"]);
    expect(shown()).toBe("B");
  });

  it("saves one at a time, so an older answer never wins", async () => {
    const finish: Array<(r?: string) => void> = [];
    const save = vi.fn(() => new Promise<void | string>((r) => { finish.push(r); }));
    render(<Title saved="A" save={save} />);
    fireEvent.click(screen.getByText("B")); fireEvent.click(screen.getByText("C"));
    expect(save).toHaveBeenCalledOnce();
    await act(async () => { finish[0](); });
    expect(screen.getByRole("status").textContent).toBe("Saving…");
    // The second fails: back to B, which did save, not to A.
    await act(async () => { finish[1]("No."); });
    expect(shown()).toBe("B");
  });

  it("takes a newer value from the page, and an inline list does not loop", () => {
    const { rerender } = render(<Title saved="A" save={async () => {}} />);
    rerender(<Title saved="Z" save={async () => {}} />);
    expect(shown()).toBe("Z");
    function Inline() { const v = useSavedValue([1, 2], async () => {}); return <p>{v.value.length}</p>; }
    render(<Inline />);
    expect(screen.getByText("2")).toBeTruthy();
  });
});

describe("SaveQueue", () => {
  const make = (send: (item: { id: string; label: string; payload: number }) => Promise<SendResult>, store: Storage | null = localStorage) =>
    new SaveQueue<number>({ send, storageKey: "door:u1:o1" }, store);

  it("knows what is worth sending again", () => {
    expect([0, 408, 429, 500, 503].every(shouldWait)).toBe(true);
    expect([400, 401, 403, 404, 409].some(shouldWait)).toBe(false);
  });

  it("keeps the order and the same key while the connection is down", async () => {
    const sent: string[] = []; let up = false;
    const q = make(async (item) => { sent.push(`${item.label}:${item.id}`); return up ? { ok: true } : offline; });
    q.start();
    const first = q.add("one", 1); const second = q.add("two", 2);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.every((s) => s === `one:${first}`)).toBe(true);
    expect(q.getSnapshot().items).toHaveLength(2);
    up = true; sent.length = 0;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent).toEqual([`one:${first}`, `two:${second}`]);
    expect(q.getSnapshot()).toEqual({ items: [], sending: false, atRisk: false });
    expect(localStorage.length).toBe(0);
  });

  it("keeps what the server refused, with the reason, and sends the rest", async () => {
    const q = make(async (item) => (item.label === "bad" ? refusedResult : { ok: true }));
    q.start(); q.add("bad", 1); q.add("good", 2);
    await vi.advanceTimersByTimeAsync(0);
    expect(q.getSnapshot().items.map((i) => [i.label, i.refused])).toEqual([["bad", refusedResult.error]]);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(q.getSnapshot().items).toHaveLength(1);
  });

  it("carries on after the page was closed, and never for another person", async () => {
    const closed = make(async () => offline);
    closed.start(); const id = closed.add("one", 1);
    await vi.advanceTimersByTimeAsync(0); closed.stop();
    const other = new SaveQueue<number>({ send: async () => ({ ok: true }), storageKey: "door:u2:o1" }, localStorage);
    other.start();
    expect(other.getSnapshot().items).toHaveLength(0);
    const send = vi.fn(async (_item: { id: string }): Promise<SendResult> => ({ ok: true }));
    const reopened = make(send); reopened.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(send.mock.calls[0][0].id).toBe(id);
  });

  it("stops sending once stopped", async () => {
    const send = vi.fn(async () => offline);
    const q = make(send); q.start(); q.add("one", 1);
    await vi.advanceTimersByTimeAsync(0); q.stop(); send.mockClear();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(send).not.toHaveBeenCalled();
  });

  it("resumes only the exact namespace when chapter and event queues share a prefix", async () => {
    const eventKey = "door:u1:o1:event-1";
    const chapter = make(async () => offline);
    const event = new SaveQueue<number>({ send: async () => offline, storageKey: eventKey }, localStorage);
    const chapterId = chapter.add("Chapter change", 1);
    const eventId = event.add("Event change", 2);
    chapter.stop();
    event.stop();
    await vi.advanceTimersByTimeAsync(0);

    const sent: string[] = [];
    const send = async (item: { id: string }): Promise<SendResult> => {
      sent.push(item.id);
      return { ok: true };
    };
    make(send).start();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([chapterId]);
    expect(localStorage.getItem(`${eventKey}:${eventId}`)).not.toBeNull();

    new SaveQueue<number>({ send, storageKey: eventKey }, localStorage).start();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([chapterId, eventId]);
    expect(localStorage.length).toBe(0);
  });

  it("still works, and says it is at risk, when the device keeps nothing", async () => {
    let up = false;
    const q = make(async () => (up ? { ok: true } : offline), null);
    q.start(); q.add("one", 1);
    await vi.advanceTimersByTimeAsync(0);
    expect(q.getSnapshot()).toMatchObject({ atRisk: true });
    up = true; q.retryWaiting();
    await vi.advanceTimersByTimeAsync(0);
    expect(q.getSnapshot()).toMatchObject({ items: [], atRisk: false });
  });

  it("ignores damaged entries", () => {
    localStorage.setItem("door:u1:o1:x", "{nope"); localStorage.setItem("door:u1:o1:y", "null");
    const q = make(async () => ({ ok: true })); q.start();
    expect(q.getSnapshot().items).toEqual([]);
  });
});

function Door({ send }: { send: () => Promise<SendResult> }) {
  const queue = useSaveQueue<number>({ storageKey: "door:u1:o1", send });
  const [n, setN] = useState(0);
  return <><button onClick={() => { queue.add(`Check in ${n}`, n); setN(n + 1); }}>Add</button><NotSaved queue={queue} /></>;
}

describe("NotSaved", () => {
  it("draws nothing until something waits, and clears when the connection is back", async () => {
    let up = false;
    render(<AppProviders><Door send={async () => (up ? { ok: true } : offline)} /></AppProviders>);
    expect(screen.queryByLabelText("Not saved yet")).toBeNull();
    fireEvent.click(screen.getByText("Add")); await flushAll();
    expect(screen.getByRole("status").textContent).toBe("1 change not saved yet");
    up = true;
    await act(async () => { window.dispatchEvent(new Event("online")); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.queryByLabelText("Not saved yet")).toBeNull();
  });

  it("asks before throwing a refused change away", async () => {
    render(<AppProviders><Door send={async () => refusedResult} /></AppProviders>);
    fireEvent.click(screen.getByText("Add")); await flushAll();
    expect(screen.getByText("Only door staff can do this.")).toBeTruthy();
    fireEvent.click(screen.getByText("Throw away")); await flushAll();
    expect(localStorage.length).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Throw away" })); await flushAll();
    expect(localStorage.length).toBe(0);
  });
});

describe("LoadView and RouteError", () => {
  const view = (props: Partial<Parameters<typeof LoadView>[0]>) => render(<LoadView loading={false} {...props}><p>Rows</p></LoadView>);
  const empty = <EmptyState title="No tasks yet" />;
  it("never shows a failed load as empty", () => {
    const onRetry = vi.fn();
    view({ error: true, empty, onRetry });
    expect(screen.queryByText("No tasks yet")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
  it("shows loading first, then empty, then the content", () => {
    view({ loading: true, empty }); expect(screen.getByRole("status").textContent).toBe("Loading"); cleanup();
    view({ empty }); expect(screen.getByText("No tasks yet")).toBeTruthy(); cleanup();
    view({ empty: false }); expect(screen.getByText("Rows")).toBeTruthy();
  });
  it("asks the server again and hides the raw error", () => {
    const reset = vi.fn();
    render(<RouteError error={new Error('relation "x"')} reset={reset} title="Reports didn't load" />);
    expect(screen.getByRole("alert").textContent).not.toContain("relation");
    act(() => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
    expect(refresh).toHaveBeenCalledOnce(); expect(reset).toHaveBeenCalledOnce();
  });
});
