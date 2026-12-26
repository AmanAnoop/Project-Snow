// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SnapBoard } from "@/components/board/snap-board";
import { boardsEnabled } from "@/lib/board/access";
import { projectMove, type BoardCommand, type BoardSaveResult } from "@/lib/board/moves";
import type { SupabaseClient } from "@supabase/supabase-js";

const initial = { revision: 1, placements: {} };
const props = {
  label: "Room board",
  pieces: [{ id: "kit", label: "Kit Alvarez" }, { id: "lee", label: "Lee Jones" }],
  slots: [{ id: "north", label: "North room" }, { id: "south", label: "South room" }],
  snapshot: initial,
};
const pick = (name: string) => fireEvent.click(screen.getByRole("button", { name: `Pick up ${name}` }));
const place = (name: string, slot: string) => fireEvent.click(screen.getByRole("button", { name: `Place ${name} in ${slot}` }));
const inSlot = (room: string, name: string) => within(screen.getByRole("region", { name: room }))
  .queryByRole("button", { name: `Pick up ${name}` });

afterEach(cleanup);

describe("snap board", () => {
  it("shows the saved placement in both views and persists undo and redo", async () => {
    let current = initial;
    const save = vi.fn(async (command: BoardCommand): Promise<BoardSaveResult> => {
      expect(command.expectedRevision).toBe(current.revision);
      current = { ...projectMove(current, command.move)!, revision: current.revision + 1 };
      return { status: "saved", snapshot: current };
    });
    render(<SnapBoard {...props} save={save} />);

    pick("Kit Alvarez");
    place("Kit Alvarez", "North room");
    await screen.findByText("Saved.");
    expect(inSlot("North room", "Kit Alvarez")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "List view" }));
    expect(inSlot("North room", "Kit Alvarez")).toBeTruthy();

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Undo" })); });
    expect(inSlot("Unplaced", "Kit Alvarez")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Redo" })); });
    expect(inSlot("North room", "Kit Alvarez")).toBeTruthy();
    expect(new Set(save.mock.calls.map(([command]) => command.clientKey)).size).toBe(3);
  });

  it("shows a pending placement and rolls it back when rejected", async () => {
    let finish!: (result: BoardSaveResult) => void;
    const save = vi.fn(() => new Promise<BoardSaveResult>((resolve) => { finish = resolve; }));
    render(<SnapBoard {...props} save={save} />);
    pick("Kit Alvarez");
    place("Kit Alvarez", "North room");
    expect(inSlot("North room", "Kit Alvarez")).toBeTruthy();
    expect(screen.getByText("Saving…")).toBeTruthy();
    pick("Lee Jones");
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => finish({ status: "failed", message: "This room is locked." }));
    expect(inSlot("Unplaced", "Kit Alvarez")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("This room is locked.");
  });

  it("shows the first writer's placement when two editors pick the same slot", async () => {
    const current = { revision: 2, placements: { lee: "north" } };
    const save = vi.fn(async (): Promise<BoardSaveResult> => ({ status: "conflict", snapshot: current }));
    render(<SnapBoard {...props} save={save} />);
    pick("Kit Alvarez");
    place("Kit Alvarez", "North room");

    expect((await screen.findByRole("alert")).textContent).toContain("The board changed.");
    expect(inSlot("North room", "Lee Jones")).toBeTruthy();
    expect(inSlot("Unplaced", "Kit Alvarez")).toBeTruthy();
    pick("Kit Alvarez");
    expect(screen.queryByRole("button", { name: "Place Kit Alvarez in North room" })).toBeNull();
  });

  it("keeps a newer snapshot received during a save", async () => {
    let finish!: (result: BoardSaveResult) => void;
    const save = () => new Promise<BoardSaveResult>((resolve) => { finish = resolve; });
    const { rerender } = render(<SnapBoard {...props} save={save} />);
    pick("Kit Alvarez");
    place("Kit Alvarez", "North room");
    rerender(<SnapBoard {...props} snapshot={{ revision: 3, placements: { lee: "north" } }} save={save} />);
    await act(async () => finish({ status: "saved", snapshot: { revision: 2, placements: { kit: "north" } } }));
    expect(inSlot("North room", "Lee Jones")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("does not replace another editor's move after pickup or accept an older snapshot", () => {
    const save = vi.fn();
    const { rerender } = render(<SnapBoard {...props} save={save} />);
    pick("Kit Alvarez");
    rerender(<SnapBoard {...props} snapshot={{ revision: 3, placements: { kit: "north" } }} save={save} />);
    rerender(<SnapBoard {...props} snapshot={{ revision: 2, placements: {} }} save={save} />);
    place("Kit Alvarez", "South room");

    expect(save).not.toHaveBeenCalled();
    expect(inSlot("North room", "Kit Alvarez")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("The board changed.");
  });

  it("keeps keyboard focus on cancel and does not submit any enclosing form", () => {
    const submit = vi.fn((event) => event.preventDefault());
    render(<form onSubmit={submit}><SnapBoard {...props} save={vi.fn()} /></form>);
    pick("Kit Alvarez");
    const choice = screen.getByRole("button", { name: "Place Kit Alvarez in North room" });
    choice.focus();
    fireEvent.keyDown(choice, { key: "Escape" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Pick up Kit Alvarez" }));
    fireEvent.click(screen.getByRole("button", { name: "List view" }));
    expect(submit).not.toHaveBeenCalled();
  });

  it("renders the authorized snapshot with no movement controls for a viewer", () => {
    render(<SnapBoard {...props} />);
    expect(screen.getByText("Kit Alvarez")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /pick up|undo|redo/i })).toBeNull();
  });

  it("requires both switches for the chapter in the request", async () => {
    const db = (boards: boolean) => ({
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { value: { boards } } }) }) }) }),
    } as unknown as SupabaseClient);
    const service = db(true);
    expect(await boardsEnabled(service, { platform_modules: { boards: true } })).toBe(true);
    expect(await boardsEnabled(service, { platform_modules: { boards: false } })).toBe(false);
    expect(await boardsEnabled(service, {})).toBe(false);
    expect(await boardsEnabled(db(false), { platform_modules: { boards: true } })).toBe(false);
  });
});
