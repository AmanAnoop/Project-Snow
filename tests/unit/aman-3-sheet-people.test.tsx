// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PeoplePicker, QuickChoices, QuickSheet, type PeoplePickerProps, type QuickSheetProps, type QuickStep } from "@/components/ui";
import { matchesPerson, toggleGroup } from "@/components/ui/people-picker";

let now = 1_000_000;
/** Time passes between taps, unless a test says otherwise. */
const wait = (ms = 1000) => { now += ms; };
beforeEach(() => { now = 1_000_000; vi.spyOn(Date, "now").mockImplementation(() => now); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

interface Answers { title: string; kind: "" | "social" | "meeting"; note: string }
const steps: QuickStep<Answers>[] = [
  { id: "title", question: "What's it called?", check: (v) => (v.title.trim() ? undefined : "Give it a name."), content: ({ values, set }) => <input aria-label="Name" value={values.title} onChange={(e) => set({ title: e.target.value })} /> },
  { id: "kind", question: "What kind?", check: (v) => (v.kind ? undefined : "Pick one."), content: ({ values, set, next }) => <QuickChoices label="Kind" value={values.kind} options={[{ value: "social", label: "Social" }, { value: "meeting", label: "Meeting" }]} onChange={(kind) => { set({ kind }); next(); }} /> },
  { id: "note", question: "Anything else?", content: ({ values, set }) => <input aria-label="Note" value={values.note} onChange={(e) => set({ note: e.target.value })} /> },
];

function Sheet({ onSubmit, start = steps }: { onSubmit: QuickSheetProps<Answers>["onSubmit"]; start?: QuickStep<Answers>[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <QuickSheet<Answers> open={open} onClose={() => setOpen(false)} title="New event" initial={{ title: "", kind: "", note: "" }} steps={start} submitLabel="Publish event" onSubmit={onSubmit} />
    </>
  );
}
const tap = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
function toLastStep() {
  tap("Open"); type("Name", "Mixer"); tap("Next"); wait(); tap("Social"); wait();
}

describe("QuickSheet", () => {
  it("asks one question at a time and starts in the field", async () => {
    render(<Sheet onSubmit={vi.fn()} />);
    tap("Open");
    expect(screen.getByRole("dialog", { name: "New event" })).toBeTruthy();
    expect(screen.queryByText("What kind?")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Name")));
  });

  it("does not open the keyboard over a list of faces", async () => {
    render(<Sheet onSubmit={vi.fn()} start={[{ id: "who", question: "Who's coming?", content: () => <PeoplePicker label="Who" people={people} value={[]} onChange={() => {}} /> }]} />);
    tap("Open");
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Who's coming?"));
  });

  it("keeps Enter in search from publishing on the last question", () => {
    const onSubmit = vi.fn();
    render(<Sheet onSubmit={onSubmit} start={[{ id: "who", question: "Who's coming?", content: () => <PeoplePicker label="Who" people={people} value={[]} onChange={() => {}} /> }]} />);
    tap("Open");
    type("Search by name", "José");
    expect(fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Enter" })).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("asks for review before submitting when the roster changes on the last question", async () => {
    const onSubmit = vi.fn();
    function WithRoster({ roster }: { roster: PeoplePickerProps["people"] }) {
      return (
        <QuickSheet open onClose={() => {}} title="New event" initial={{ who: ["a", "b"] }} submitLabel="Publish event"
          steps={[{ id: "who", question: "Who's coming?", content: ({ values, set }) => (
            <PeoplePicker label="Who" people={roster} value={values.who} onChange={(who) => set({ who })} />
          ) }]} onSubmit={onSubmit} />
      );
    }
    const { rerender } = render(<WithRoster roster={people} />);
    expect(screen.getByText("2 people")).toBeTruthy();
    rerender(<WithRoster roster={people.filter((person) => person.id !== "b")} />);
    expect(screen.getByText("1 person")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sam Lee, Treasurer" })).toBeNull();
    tap("Publish event");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Use updated selection" }));
    tap("Use updated selection");
    await act(async () => tap("Publish event"));
    expect(onSubmit.mock.calls[0][0]).toEqual({ who: ["a"] });
  });

  it("says what is missing and stays on the question", () => {
    render(<Sheet onSubmit={vi.fn()} />);
    tap("Open"); tap("Next");
    expect(screen.getByRole("alert").textContent).toBe("Give it a name.");
    type("Name", "Mixer");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("goes on after a one-tap answer and sends every answer", async () => {
    const onSubmit = vi.fn();
    render(<Sheet onSubmit={onSubmit} />);
    toLastStep(); type("Note", "Bring ice");
    await act(async () => tap("Publish event"));
    expect(onSubmit.mock.calls[0][0]).toEqual({ title: "Mixer", kind: "social", note: "Bring ice" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("ignores the rest of a double tap, so nothing is skipped, answered or sent by accident", () => {
    const onSubmit = vi.fn();
    render(<Sheet onSubmit={onSubmit} />);
    tap("Open"); type("Name", "Mixer"); tap("Next");
    wait(100); tap("Social");
    expect(screen.getByText("What kind?")).toBeTruthy();
    wait(); tap("Social"); wait(100); tap("Publish event");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("sends once while saving and cannot be closed halfway", async () => {
    let finish = () => {};
    const onSubmit = vi.fn(() => new Promise<void>((r) => { finish = r; }));
    render(<Sheet onSubmit={onSubmit} />);
    toLastStep(); tap("Publish event"); tap("Publish event");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(screen.getByRole("dialog")).toBeTruthy();
    await act(async () => finish());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps one key for every try until it saves, then uses a new one", async () => {
    const onSubmit = vi.fn<QuickSheetProps<Answers>["onSubmit"]>()
      .mockResolvedValueOnce("You're offline.")
      .mockRejectedValueOnce(new Error('relation "x"'))
      .mockResolvedValue(undefined);
    render(<Sheet onSubmit={onSubmit} />);
    toLastStep();
    await act(async () => tap("Publish event"));
    expect(screen.getByRole("alert").textContent).toBe("You're offline.");
    await act(async () => tap("Publish event"));
    expect(screen.getByRole("alert").textContent).toBe("Couldn't save that. Try again.");
    await act(async () => tap("Publish event"));
    wait(); toLastStep();
    await act(async () => tap("Publish event"));
    const keys = onSubmit.mock.calls.map(([, meta]) => meta.clientKey);
    expect(new Set(keys.slice(0, 3)).size).toBe(1);
    expect(keys[3]).not.toBe(keys[0]);
  });

  it("keeps the answers when closed and clears them once saved", async () => {
    render(<Sheet onSubmit={vi.fn()} />);
    toLastStep();
    tap("Close dialog"); tap("Open");
    expect(screen.getByText("Anything else?")).toBeTruthy();
    tap("Back"); wait(); tap("Back"); wait();
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Mixer");
    tap("Next"); wait(); tap("Next"); wait();
    await act(async () => tap("Publish event"));
    wait(); tap("Open");
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("");
  });
});

const people = [
  { id: "a", name: "José Núñez", detail: "Junior" },
  { id: "b", name: "Sam Lee", detail: "Treasurer" },
  { id: "c", name: "Sam Lee", detail: "Senior" },
  { id: "d", name: "Omar Diaz" },
];
function Picker(props: Partial<PeoplePickerProps>) {
  const [value, setValue] = useState<string[]>(props.value ?? []);
  return <PeoplePicker label="Who's coming?" people={people} {...props} value={value} onChange={(ids) => { setValue(ids); props.onChange?.(ids); }} />;
}

describe("PeoplePicker", () => {
  it("counts each person once when groups overlap", () => {
    const onChange = vi.fn();
    render(<Picker onChange={onChange} groups={[{ id: "g1", label: "Juniors", memberIds: ["a", "b"] }, { id: "g2", label: "Officers", memberIds: ["b", "c"] }]} />);
    fireEvent.click(screen.getByRole("button", { name: /Juniors/ }));
    fireEvent.click(screen.getByRole("button", { name: /Officers/ }));
    expect(screen.getByText("3 people")).toBeTruthy();
    expect([...onChange.mock.lastCall![0]].sort()).toEqual(["a", "b", "c"]);
  });

  it("never adds someone in a group who is not on the list", () => {
    const onChange = vi.fn();
    render(<Picker onChange={onChange} groups={[{ id: "g", label: "Everyone", memberIds: ["a", "hidden"] }]} />);
    fireEvent.click(screen.getByRole("button", { name: /Everyone/ }));
    expect(onChange.mock.lastCall![0]).toEqual(["a"]);
  });

  it("shows part of a group as mixed", () => {
    render(<Picker value={["a"]} groups={[{ id: "g", label: "Juniors", memberIds: ["a", "b"] }]} />);
    const group = screen.getByRole("button", { name: /Juniors/ });
    expect(group.getAttribute("aria-pressed")).toBe("mixed");
    expect(group.textContent).toContain("1 of 2");
  });

  it("puts the usual people first and hides the rest behind one tap", () => {
    render(<Picker suggested={["d", "gone"]} firstFaces={2} />);
    const faces = () => within(screen.getAllByRole("list")[0]).getAllByRole("button").map((b) => b.getAttribute("aria-label"));
    expect(faces()).toEqual(["Omar Diaz", "José Núñez, Junior"]);
    fireEvent.click(screen.getByRole("button", { name: "Show all 4" }));
    expect(faces()).toHaveLength(4);
  });

  it("finds people without accents and tells same names apart", () => {
    render(<Picker firstFaces={1} />);
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "nunez jose" } });
    expect(screen.getByRole("button", { name: "José Núñez, Junior" })).toBeTruthy();
    fireEvent.change(search, { target: { value: "sam" } });
    expect(screen.getByRole("button", { name: "Sam Lee, Senior" })).toBeTruthy();
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByText('No one matches "zzz"')).toBeTruthy();
  });

  it("clears the selection and explains the change when nobody remains eligible", () => {
    const onChange = vi.fn();
    render(<Picker people={[]} value={["a", "gone"]} onChange={onChange} />);
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(screen.getByText("No one chosen")).toBeTruthy();
    expect(screen.getByText(/We removed people who left the list/)).toBeTruthy();
  });

  it("replaces the choice when only one person is wanted", () => {
    const onChange = vi.fn();
    render(<Picker single onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Omar Diaz" }));
    fireEvent.click(screen.getByRole("button", { name: "José Núñez, Junior" }));
    expect(onChange.mock.lastCall![0]).toEqual(["a"]);
  });

  it("says so when there is no one to choose", () => {
    render(<Picker people={[]} />);
    expect(screen.getByText("No one to choose yet")).toBeTruthy();
  });

  it("takes a full group away again, and an empty group changes nothing", () => {
    expect(toggleGroup(["a", "b", "c"], ["a", "b"])).toEqual(["c"]);
    expect(toggleGroup(["a"], [])).toEqual(["a"]);
    expect(matchesPerson(people[0], "  ")).toBe(true);
  });
});
