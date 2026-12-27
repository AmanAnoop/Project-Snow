// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import axe from "axe-core";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: toast }));

import { HouseBuilder, nextRoomNumber, type BuilderRoom } from "@/components/housing/house-builder";

const ORG = "11111111-1111-4111-8111-111111111111";
type Spot = { roomId: string; floor: number; x: number; y: number; w: number; h: number };
type Layout = { template: string; floors: number; cols: number; rows: number; revision: number } | null;

/** A pretend server holding one chapter's drawing, with the same rules as the real one. */
let server: { on: boolean; canEdit: boolean; layout: Layout; spots: Spot[]; rooms: BuilderRoom[]; failNext?: string; conflictNext?: boolean };
let calls: Array<{ method: string; url: string; body: Record<string, unknown> | null }>;

function respond(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  calls = [];
  server = { on: true, canEdit: true, layout: null, spots: [], rooms: [] };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, url, body });
    if (url.startsWith("/api/housing/layout")) {
      if (!server.on) return respond(404, { error: "off" });
      const snap = () => ({ layout: server.layout, spots: server.spots });
      if (method === "GET") return respond(200, { ...snap(), canEdit: server.canEdit });
      if (method === "PUT") {
        if (server.layout && body.expectedRevision !== server.layout.revision) return respond(409, { status: "conflict", ...snap() });
        server.layout = { template: body.template, floors: body.floors, cols: body.cols, rows: body.rows, revision: (server.layout?.revision ?? -1) + 1 };
        return respond(200, { status: "saved", ...snap() });
      }
      if (server.conflictNext) {
        server.conflictNext = false;
        server.layout = { ...server.layout!, revision: server.layout!.revision + 5 };
        return respond(409, { status: "conflict", ...snap() });
      }
      if (server.failNext) {
        const error = server.failNext;
        server.failNext = undefined;
        return respond(409, { status: "failed", error });
      }
      server.spots = server.spots.filter((s) => s.roomId !== body.roomId);
      if (body.box) server.spots.push({ roomId: body.roomId, ...body.box });
      server.layout = { ...server.layout!, revision: server.layout!.revision + 1 };
      return respond(200, { status: "saved", ...snap() });
    }
    if (url === "/api/housing/rooms") {
      const room = { id: `room-${server.rooms.length + 1}`, room_number: body.roomNumber, capacity: body.capacity };
      server.rooms.push(room);
      return respond(201, room);
    }
    return respond(404, {});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); toast.error.mockReset(); });

/** Renders the builder with the server's rooms, re-rendering when it adds one. */
function Harness() {
  return <HouseBuilder orgId={ORG} rooms={[...server.rooms]} onRoomsChanged={() => rerender()} />;
}
let rerender: () => void = () => {};
function show() {
  const view = render(<Harness />);
  rerender = () => view.rerender(<Harness />);
  return view;
}

describe("room numbers", () => {
  it("numbers rooms by floor and skips numbers in use", () => {
    expect(nextRoomNumber(1, [])).toBe("101");
    expect(nextRoomNumber(2, ["201", "202", "204"])).toBe("203");
  });
});

describe("the house builder", () => {
  it("shows nothing when its switch is off", async () => {
    server.on = false;
    const { container } = show();
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(container.textContent).toBe("");
  });

  it("someone new draws a two-floor, eight-room house in a dozen taps", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: /Two-story house/ }));
    let taps = 1;
    for (const floor of [1, 2]) {
      fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^Floor ${floor}`) }));
      taps += 1;
      for (let i = 0; i < 4; i += 1) {
        const add = await screen.findByRole("button", { name: `Add a room on floor ${floor}` });
        await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false));
        fireEvent.click(add);
        taps += 1;
        await screen.findByText(new RegExp(`Room ${floor}0${i + 1} saved on floor ${floor}`));
      }
      fireEvent.click(screen.getByRole("button", { name: "Back to all floors" }));
      taps += 1;
    }
    expect(server.spots).toHaveLength(8);
    expect(server.rooms.map((r) => r.room_number)).toEqual(["101", "102", "103", "104", "201", "202", "203", "204"]);
    expect(await screen.findByRole("button", { name: /^Floor 2.*4 rooms/ })).toBeTruthy();
    expect(taps).toBeLessThanOrEqual(13);
  });

  it("places a room from the tray by tapping the room and then a square", async () => {
    server.rooms = [{ id: "r1", room_number: "101", capacity: 2 }];
    server.layout = { template: "blank", floors: 1, cols: 12, rows: 8, revision: 0 };
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    fireEvent.click(screen.getByRole("button", { name: "Room 101" }));
    expect(screen.getByText(/^Now tap the square for the top-left corner of Room 101\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Square 5 across, 2 down" }));
    await screen.findByText("Room 101 saved on floor 1.");
    expect(server.spots).toEqual([{ roomId: "r1", floor: 1, x: 4, y: 1, w: 3, h: 2 }]);
    expect(calls.at(-1)?.body).toMatchObject({ expectedRevision: 0 });
  });

  it("says why a spot won't work, before asking the server", async () => {
    server.rooms = [{ id: "r1", room_number: "101", capacity: 2 }, { id: "r2", room_number: "102", capacity: 2 }];
    server.layout = { template: "blank", floors: 1, cols: 12, rows: 8, revision: 1 };
    server.spots = [{ roomId: "r1", floor: 1, x: 0, y: 0, w: 3, h: 2 }];
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    fireEvent.click(screen.getByRole("button", { name: "Room 102" }));
    const before = calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Square 2 across, 1 down" }));
    expect(await screen.findByText("That spot overlaps another room.")).toBeTruthy();
    expect(calls.length).toBe(before);
  });

  it("shows a move as saving until the server says it's saved, and puts it back if refused", async () => {
    server.rooms = [{ id: "r1", room_number: "101", capacity: 2 }];
    server.layout = { template: "blank", floors: 1, cols: 12, rows: 8, revision: 0 };
    server.failNext = "That room would be outside the house.";
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    fireEvent.click(screen.getByRole("button", { name: "Room 101" }));
    fireEvent.click(screen.getByRole("button", { name: "Square 1 across, 1 down" }));
    expect(screen.getByRole("button", { name: /Room 101, saving/ })).toBeTruthy();
    await screen.findByText("Room 101 wasn't moved. That room would be outside the house.");
    expect(screen.getByRole("button", { name: "Room 101" })).toBeTruthy();
    expect(server.spots).toEqual([]);
  });

  it("when someone else changed the house, shows the latest and asks again", async () => {
    server.rooms = [{ id: "r1", room_number: "101", capacity: 2 }];
    server.layout = { template: "blank", floors: 1, cols: 12, rows: 8, revision: 0 };
    server.conflictNext = true;
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    fireEvent.click(screen.getByRole("button", { name: "Room 101" }));
    fireEvent.click(screen.getByRole("button", { name: "Square 1 across, 1 down" }));
    await screen.findByText("Someone else changed the house. This is the latest, so choose again.");
    fireEvent.click(screen.getByRole("button", { name: "Room 101" }));
    fireEvent.click(screen.getByRole("button", { name: "Square 1 across, 1 down" }));
    await screen.findByText("Room 101 saved on floor 1.");
    expect(calls.at(-1)?.body).toMatchObject({ expectedRevision: 5 });
  });

  it("a placed room goes back to the tray", async () => {
    server.rooms = [{ id: "r1", room_number: "101", capacity: 2 }];
    server.layout = { template: "blank", floors: 1, cols: 12, rows: 8, revision: 3 };
    server.spots = [{ roomId: "r1", floor: 1, x: 0, y: 0, w: 3, h: 2 }];
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    fireEvent.click(screen.getByRole("button", { name: /Room 101, placed/ }));
    fireEvent.click(screen.getByRole("button", { name: "Back to tray" }));
    await screen.findByText("Room 101 is back in the tray.");
    expect(server.spots).toEqual([]);
  });

  it("works from the keyboard: arrows move between squares, Enter places, focus lands on the room", async () => {
    server.rooms = [{ id: "r1", room_number: "101", capacity: 2 }];
    server.layout = { template: "blank", floors: 1, cols: 6, rows: 4, revision: 0 };
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    fireEvent.click(screen.getByRole("button", { name: "Room 101" }));
    const first = screen.getByRole("button", { name: "Square 1 across, 1 down" });
    expect(first.tabIndex).toBe(0);
    expect(screen.getByRole("button", { name: "Square 2 across, 1 down" }).tabIndex).toBe(-1);
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Square 2 across, 2 down" }));
    fireEvent.click(document.activeElement!);
    await screen.findByText("Room 101 saved on floor 1.");
    expect(server.spots).toEqual([{ roomId: "r1", floor: 1, x: 1, y: 1, w: 3, h: 2 }]);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /Room 101, placed/ })));
  });

  it("Escape puts a picked room down", async () => {
    server.rooms = [{ id: "r1", room_number: "101", capacity: 2 }];
    server.layout = { template: "blank", floors: 1, cols: 6, rows: 4, revision: 0 };
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    fireEvent.click(screen.getByRole("button", { name: "Room 101" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Square 1 across, 1 down" }), { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Square 1 across, 1 down" })).toBeNull();
  });

  it("a placed room can move one square over by tapping beside itself", async () => {
    server.rooms = [{ id: "r1", room_number: "101", capacity: 2 }];
    server.layout = { template: "blank", floors: 1, cols: 12, rows: 8, revision: 3 };
    server.spots = [{ roomId: "r1", floor: 1, x: 0, y: 0, w: 3, h: 2 }];
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    fireEvent.click(screen.getByRole("button", { name: /Room 101, placed/ }));
    expect(screen.getByRole("button", { name: /Room 101, placed/ }).className).toMatch(/pointer-events-none/);
    fireEvent.click(screen.getByRole("button", { name: "Square 2 across, 1 down" }));
    await screen.findByText("Room 101 saved on floor 1.");
    expect(server.spots).toEqual([{ roomId: "r1", floor: 1, x: 1, y: 0, w: 3, h: 2 }]);
  });

  it("waits for one save before the next, so quick taps don't trip over each other", async () => {
    server.layout = { template: "two_story", floors: 2, cols: 12, rows: 6, revision: 0 };
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    const add = screen.getByRole("button", { name: "Add a room on floor 1" });
    fireEvent.click(add);
    fireEvent.click(add);
    await screen.findByText("Room 101 saved on floor 1.");
    expect(server.rooms.map((r) => r.room_number)).toEqual(["101"]);
    expect(calls.filter((c) => c.url === "/api/housing/rooms")).toHaveLength(1);
  });

  it("new rooms get the bed count chosen, and show it", async () => {
    server.layout = { template: "blank", floors: 1, cols: 12, rows: 8, revision: 0 };
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    fireEvent.click(screen.getByRole("button", { name: "3 beds" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a room on floor 1" }));
    await screen.findByText("Room 101 saved on floor 1.");
    expect(calls.find((c) => c.url === "/api/housing/rooms")?.body).toMatchObject({ capacity: 3, roomNumber: "101", floor: 1 });
    expect(screen.getByText("3 beds")).toBeTruthy();
  });

  it("going back to all floors keeps focus on the floor just left", async () => {
    server.layout = { template: "two_story", floors: 2, cols: 12, rows: 6, revision: 0 };
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    fireEvent.click(screen.getByRole("button", { name: "Back to all floors" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Floor 1/ })));
  });

  it("members see the drawing and nothing to change", async () => {
    server.canEdit = false;
    server.rooms = [{ id: "r1", room_number: "101", capacity: 2 }];
    server.layout = { template: "blank", floors: 1, cols: 12, rows: 8, revision: 3 };
    server.spots = [{ roomId: "r1", floor: 1, x: 0, y: 0, w: 3, h: 2 }];
    show();
    expect(screen.queryByRole("button", { name: /Add floor/ })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    expect(screen.getByText("Room 101")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add a room/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Room 101/ })).toBeNull();
  });

  it("members see nothing until an officer has drawn the house", async () => {
    server.canEdit = false;
    const { container } = show();
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(container.textContent).toBe("");
  });

  it("has no accessibility problems axe can find, and big enough buttons", async () => {
    server.rooms = [{ id: "r1", room_number: "101", capacity: 2 }];
    server.layout = { template: "blank", floors: 1, cols: 6, rows: 4, revision: 0 };
    const { container } = show();
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    fireEvent.click(screen.getByRole("button", { name: "Room 101" }));
    const result = await axe.run(container, { rules: { "color-contrast": { enabled: false }, region: { enabled: false }, "target-size": { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    for (const name of ["Add a room on floor 1", "Small", "Medium", "Large", "2 beds", "Back to all floors"]) {
      expect(screen.getByRole("button", { name }).className).toMatch(/\bh-11\b/);
    }
  });
});
