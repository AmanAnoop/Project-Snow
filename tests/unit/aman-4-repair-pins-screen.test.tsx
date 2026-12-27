// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { HouseBuilder, type BuilderRoom } from "@/components/housing/house-builder";

const ORG = "11111111-1111-4111-8111-111111111111";
const rooms: BuilderRoom[] = [
  { id: "r1", room_number: "101", capacity: 2 },
  { id: "r2", room_number: "102", capacity: 1 },
];
let canEdit: boolean;

beforeEach(() => {
  canEdit = false;
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
    layout: { template: "blank", floors: 1, cols: 12, rows: 8, revision: 1 },
    spots: [
      { roomId: "r1", floor: 1, x: 0, y: 0, w: 3, h: 2 },
      { roomId: "r2", floor: 1, x: 3, y: 0, w: 3, h: 2 },
    ],
    canEdit,
  }))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("repairs as pins on rooms", () => {
  it("a member taps their own room to report a repair, and sees their open ones", async () => {
    const report = vi.fn();
    render(<HouseBuilder orgId={ORG} rooms={rooms} onRoomsChanged={() => {}} repairs={{ r1: 1 }} myRoomIds={["r1"]} onReport={report} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    const mine = screen.getByRole("button", { name: "Room 101, your room. 1 repair open. Report a repair" });
    fireEvent.click(mine);
    expect(report).toHaveBeenCalledWith("r1");
    expect(screen.getByText("Tap to report a repair")).toBeTruthy();
  });

  it("a small room keeps to a short pin and leaves out the hint", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      layout: { template: "blank", floors: 1, cols: 12, rows: 8, revision: 1 },
      spots: [{ roomId: "r1", floor: 1, x: 0, y: 0, w: 2, h: 2 }],
      canEdit: false,
    }))));
    render(<HouseBuilder orgId={ORG} rooms={rooms} onRoomsChanged={() => {}} repairs={{ r1: 1 }} myRoomIds={["r1"]} onReport={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    expect(screen.getByText("1 open")).toBeTruthy();
    expect(screen.queryByText("Tap to report a repair")).toBeNull();
    expect(screen.getByRole("button", { name: "Room 101, your room. 1 repair open. Report a repair" })).toBeTruthy();
  });

  it("other rooms aren't buttons for a member", async () => {
    render(<HouseBuilder orgId={ORG} rooms={rooms} onRoomsChanged={() => {}} myRoomIds={["r1"]} onReport={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    expect(screen.queryByRole("button", { name: /Room 102/ })).toBeNull();
    expect(screen.getByText("Room 102")).toBeTruthy();
  });

  it("officers see each room's open repairs on the drawing", async () => {
    canEdit = true;
    render(<HouseBuilder orgId={ORG} rooms={rooms} onRoomsChanged={() => {}} repairs={{ r1: 2, r2: 1 }} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    expect(screen.getByText("2 repairs open")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Room 102, placed\. 1 repair open\./ })).toBeTruthy();
  });

  it("a room with no open repairs shows no pin", async () => {
    canEdit = true;
    render(<HouseBuilder orgId={ORG} rooms={rooms} onRoomsChanged={() => {}} repairs={{}} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    expect(screen.queryByText(/repairs? open/)).toBeNull();
  });
});
