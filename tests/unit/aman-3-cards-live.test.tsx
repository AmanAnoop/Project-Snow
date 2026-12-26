// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CardStack, LiveCount, LivePreview, ProgressRing, SentenceEditor, sentenceText, useLiveCount,
  type CardStackProps, type LiveCountOptions, type PreviewResult, type SentencePart, type SentenceValues,
} from "@/components/ui";
import { readSlot } from "@/components/ui/sentence-editor";

const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

type Ask = { id: string; name: string };
const asks: Ask[] = [{ id: "1", name: "Sam" }, { id: "2", name: "Omar" }, { id: "3", name: "Eli" }];
const stack = (onDecide: CardStackProps<Ask>["onDecide"], more: Partial<CardStackProps<Ask>> = {}) => (
  <CardStack items={asks} getKey={(a) => a.id} getName={(a) => a.name} renderCard={(a) => <p>Card {a.name}</p>}
    left={{ label: "Deny", done: "Denied" }} right={{ label: "Approve", done: "Approved" }} onDecide={onDecide} {...more} />
);

describe("CardStack", () => {
  it("holds a decision for five seconds, then sends it once", async () => {
    const onDecide = vi.fn();
    render(stack(onDecide));
    tap("Approve: Sam");
    expect(screen.getByRole("status").textContent).toContain("Approved Sam");
    expect(screen.getByText("Card Omar")).toBeTruthy();
    await pass(4900); expect(onDecide).not.toHaveBeenCalled();
    await pass(200); expect(onDecide.mock.calls).toEqual([[asks[0], "right"]]);
    expect(screen.queryByRole("button", { name: "Undo: Sam" })).toBeNull();
  });

  it("sends nothing after undo and brings the card back", async () => {
    const onDecide = vi.fn();
    render(stack(onDecide));
    tap("Deny: Sam"); tap("Undo: Sam"); await pass(10_000);
    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.getByText("Card Sam")).toBeTruthy();
  });

  it("does not decide the next card on a double tap", async () => {
    const onDecide = vi.fn();
    render(stack(onDecide));
    tap("Approve: Sam"); await pass(100); tap("Approve: Omar"); await pass(10_000);
    expect(onDecide).toHaveBeenCalledOnce();
  });

  it("keeps each card undoable for five seconds even when another decision follows", async () => {
    const onDecide = vi.fn();
    render(stack(onDecide));
    tap("Approve: Sam"); await pass(400); tap("Deny: Omar");
    expect(onDecide).not.toHaveBeenCalled();
    await pass(4500);
    tap("Undo: Sam");
    expect(screen.getByText("Card Sam")).toBeTruthy();
    await pass(499);
    expect(onDecide).not.toHaveBeenCalled();
    await pass(1);
    expect(onDecide.mock.calls).toEqual([[asks[1], "left"]]);
  });

  it("does not send early when the phone is put away or the stack unmounts", async () => {
    const onDecide = vi.fn();
    const { unmount } = render(stack(onDecide));
    tap("Approve: Sam");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    fireEvent(window, new Event("pagehide"));
    unmount();
    await pass(4999);
    expect(onDecide).not.toHaveBeenCalled();
    await pass(1);
    expect(onDecide.mock.calls).toEqual([[asks[0], "right"]]);
  });

  it.each([
    ["a reason", async () => "You can't approve your own request.", "You can't approve your own request."],
    ["a crash", async () => { throw new Error('relation "x"'); }, "Couldn't save that. Try again."],
  ])("brings the card back with %s", async (_n, onDecide, text) => {
    render(stack(onDecide));
    tap("Approve: Sam"); await pass(5100);
    expect(screen.getByText("Card Sam")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe(text);
  });

  it("shows a list one tap away that decides the same way", async () => {
    const onDecide = vi.fn();
    render(stack(onDecide));
    tap("Show as a list");
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    tap("Deny: Omar"); await pass(5100);
    expect(onDecide).toHaveBeenCalledWith(asks[1], "left");
  });

  it("says when nothing is left", async () => {
    render(stack(vi.fn(), { items: [asks[0]] }));
    tap("Approve: Sam");
    expect(screen.getByText("All done")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Undo: Sam" })).toBeTruthy();
  });

  const card = () => document.querySelector("[data-swipe-card]")!;
  const drag = (x: number, y = 0) => {
    fireEvent.pointerDown(card(), { clientX: 200, clientY: 200, pointerId: 1, isPrimary: true, button: 0 });
    fireEvent.pointerMove(card(), { clientX: 200 + x / 2, clientY: 200 + y / 2, pointerId: 1 });
    fireEvent.pointerMove(card(), { clientX: 200 + x, clientY: 200 + y, pointerId: 1 });
    fireEvent.pointerUp(card(), { clientX: 200 + x, clientY: 200 + y, pointerId: 1 });
  };
  it("decides on a long swipe, not on a short one or while scrolling", () => {
    render(stack(vi.fn()));
    drag(40); drag(30, 300); drag(150, 400);
    expect(screen.getByText("Card Sam")).toBeTruthy();
    drag(-150);
    expect(screen.getByRole("status").textContent).toContain("Denied Sam");
  });
  it("has no swipe for serious things", () => {
    render(stack(vi.fn(), { swipe: false }));
    drag(-200);
    expect(screen.getByText("Card Sam")).toBeTruthy();
  });
});

const parts: SentencePart[] = [
  "Members who owe ", { id: "amount", kind: "money", label: "Amount", min: 1, max: 500 },
  " for ", { id: "days", kind: "number", label: "Days", min: 1, max: 90, unit: ["day", "days"], quick: [7, 14] },
  " can't ", { id: "what", kind: "choice", label: "What", options: [{ value: "rsvp", label: "RSVP to socials" }, { value: "guest", label: "bring guests" }] }, ".",
];
function Rule({ onChange }: { onChange?: (v: SentenceValues) => void }) {
  const [values, setValues] = useState<SentenceValues>({ amount: 25, days: 7, what: "rsvp" });
  return <SentenceEditor parts={parts} values={values} onChange={(v) => { setValues(v); onChange?.(v); }} />;
}

describe("SentenceEditor", () => {
  it("reads as a sentence", () => {
    expect(sentenceText(parts, { amount: 25, days: 1, what: "guest" })).toBe("Members who owe $25 for 1 day can't bring guests.");
    expect(sentenceText(parts, { amount: 25, days: 7 })).toBe("Members who owe $25 for 7 days can't choose what.");
  });
  it("never passes on a value outside the limits, and says what the rule still is", () => {
    const onChange = vi.fn();
    render(<Rule onChange={onChange} />);
    tap(/^Amount/);
    fireEvent.change(screen.getByLabelText("Amount", { selector: "input" }), { target: { value: "900" } });
    expect(screen.getByText("The most is $500.")).toBeTruthy();
    expect(screen.getByText("The rule still says $25.")).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Amount", { selector: "input" }), { target: { value: "$40.50" } });
    expect(onChange.mock.lastCall![0].amount).toBe(40.5);
  });
  it("changes with one tap on a common value or a choice, and gives the keyboard back", () => {
    const onChange = vi.fn();
    render(<Rule onChange={onChange} />);
    tap(/^Days/); tap("14 days");
    expect(onChange.mock.lastCall![0].days).toBe(14);
    tap(/^What/); tap("bring guests");
    expect(onChange.mock.lastCall![0].what).toBe("guest");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("What: bring guests. Change");
  });
  it("closes one value on Escape without closing the sheet around it", () => {
    const outer = vi.fn();
    render(<div onKeyDown={outer}><Rule /></div>);
    tap(/^Days/);
    fireEvent.keyDown(screen.getByLabelText("Days", { selector: "input" }), { key: "Escape" });
    expect(screen.queryByLabelText("Days", { selector: "input" })).toBeNull();
    expect(outer).not.toHaveBeenCalled();
  });
  it("reads numbers strictly", () => {
    const money = parts[1] as Parameters<typeof readSlot>[0]; const days = parts[3] as Parameters<typeof readSlot>[0];
    expect(readSlot({ ...money, max: undefined }, "$1,000.25")).toEqual({ value: 1000.25 });
    for (const bad of ["", "-5", "1e3", "2.555", "abc", "1,00", "1,234,56", "9".repeat(310)]) {
      expect(readSlot(money, bad)).toHaveProperty("error");
    }
    expect(readSlot(days, "7.5")).toHaveProperty("error");
    expect(readSlot(days, "0")).toEqual({ error: "The least is 1 day." });
  });
});

describe("LivePreview", () => {
  const who = (n: number, total?: number): PreviewResult => ({ people: Array.from({ length: n }, (_, i) => ({ id: String(i), name: `P${i}` })), total });
  it("never shows an old answer for a new rule, and holds the save until it knows", async () => {
    const answers: Record<string, (r: PreviewResult) => void> = {};
    const onReady = vi.fn();
    const props = { title: "Can't RSVP", onReady };
    const load = (key: string) => () => new Promise<PreviewResult>((r) => { answers[key] = r; });
    const { rerender } = render(<LivePreview {...props} previewKey="a" load={load("a")} />);
    await pass(300);
    rerender(<LivePreview {...props} previewKey="b" load={load("b")} />);
    await pass(300);
    await act(async () => { answers.b(who(2)); });
    await act(async () => { answers.a(who(9)); });
    expect(screen.getByRole("status").textContent).toBe("2 people");
    expect(onReady.mock.calls.map(([n]) => n)).toEqual([null, null, 2]);
  });
  it("waits for a pause in typing", async () => {
    const load = vi.fn(async () => who(1));
    const { rerender } = render(<LivePreview title="t" previewKey="1" load={load} />);
    for (const k of ["12", "125"]) { await pass(100); rerender(<LivePreview title="t" previewKey={k} load={load} />); }
    await pass(400);
    expect(load).toHaveBeenCalledOnce();
    expect(screen.getByRole("status").textContent).toBe("1 person");
  });
  it("clears names, faces and totals as soon as the audience changes, including when switching back", async () => {
    const oldAudience = { people: [{ id: "a", name: "Previous Person", src: "/previous.png" }], note: "Previous total" };
    const load = async () => oldAudience;
    const { rerender } = render(<LivePreview title="Audience" previewKey="first" load={load} />);
    await pass(300);
    tap("See who");
    expect(screen.getByText("Previous Person")).toBeTruthy();
    expect(document.querySelector('img[src="/previous.png"]')).toBeTruthy();

    for (const key of ["second", "first"]) {
      rerender(<LivePreview title="Audience" previewKey={key} load={load} />);
      expect(screen.getByRole("status").textContent).toBe("Checking who this affects");
      expect(screen.queryByText("Previous Person")).toBeNull();
      expect(screen.queryByText(/Previous total/)).toBeNull();
      expect(document.querySelector('img[src="/previous.png"]')).toBeNull();
    }
  });
  it("says it couldn't check instead of showing no one", async () => {
    const load = vi.fn<() => Promise<PreviewResult>>().mockRejectedValueOnce(new Error("x")).mockResolvedValue(who(0));
    const onReady = vi.fn();
    render(<LivePreview title="t" previewKey="1" load={load} onReady={onReady} />);
    await pass(300);
    expect(screen.getByRole("alert").textContent).toContain("Couldn't check who this affects");
    expect(onReady).not.toHaveBeenCalledWith(0);
    tap("Try again"); await pass(300);
    expect(screen.getByRole("status").textContent).toBe("No one right now");
    expect(onReady).toHaveBeenLastCalledWith(0);
  });
  it("counts everyone when only some names were sent", async () => {
    render(<LivePreview title="t" previewKey="1" load={async () => who(3, 148)} />);
    await pass(300);
    expect(screen.getByRole("status").textContent).toBe("148 people");
    tap("See who");
    expect(screen.getByText("and 145 more")).toBeTruthy();
  });
});

function Count(props: LiveCountOptions) { return <LiveCount live={useLiveCount(props)} label="inside" of={150} />; }
describe("useLiveCount and LiveCount", () => {
  it("asks the server again on every change, one question at a time", async () => {
    let changed = () => {}; const stop = vi.fn(); const answers: Array<(n: number) => void> = [];
    const load = vi.fn(() => new Promise<number>((r) => { answers.push(r); }));
    const { unmount } = render(<Count load={load} subscribe={(c) => { changed = c; return stop; }} />);
    changed(); changed(); changed();
    expect(load).toHaveBeenCalledOnce();
    await act(async () => { answers[0](1); });
    expect(load).toHaveBeenCalledTimes(2);
    await act(async () => { answers[1](4); });
    expect(screen.getByText("4")).toBeTruthy();
    expect(screen.getByText("of 150")).toBeTruthy();
    unmount(); expect(stop).toHaveBeenCalledOnce();
  });
  it("keeps the last number and says it is old, then recovers", async () => {
    const load = vi.fn<() => Promise<number>>().mockResolvedValueOnce(12).mockRejectedValueOnce(new Error("x")).mockResolvedValue(13);
    render(<Count load={load} everyMs={1000} />);
    await pass(0); await pass(1000);
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Not updating. Last count at");
    await pass(1000);
    expect(screen.getByText("13")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("");
  });
  it("never shows zero when the first count fails", async () => {
    render(<Count load={async () => { throw new Error("x"); }} />);
    await pass(0);
    expect(screen.queryByText("0")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Couldn't load the count");
  });
});

describe("ProgressRing", () => {
  const ring = () => screen.getByRole("progressbar");
  it.each([[5, 10, "50", "5 of 10"], [12, 10, "100", "12 of 10"], [9.99, 10, "99", "9.99 of 10"], [3, 0, "0", "3"], [-2, 10, "0", "-2 of 10"]])("%s of %s", (value, goal, now, text) => {
    render(<ProgressRing value={value} goal={goal} label="Service hours" />);
    expect(ring().getAttribute("aria-valuenow")).toBe(now);
    expect(ring().getAttribute("aria-valuetext")).toBe(text);
  });
});
