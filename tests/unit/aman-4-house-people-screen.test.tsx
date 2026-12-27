// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: toast }));

import { HouseBuilder, type BuilderPeople, type BuilderRoom } from "@/components/housing/house-builder";

const ORG = "11111111-1111-4111-8111-111111111111";
const rooms: BuilderRoom[] = [
  { id: "r1", room_number: "101", capacity: 2 },
  { id: "r2", room_number: "102", capacity: 1 },
];
const layout = { template: "blank", floors: 1, cols: 12, rows: 8, revision: 2 };
const spots = [
  { roomId: "r1", floor: 1, x: 0, y: 0, w: 3, h: 2 },
  { roomId: "r2", floor: 1, x: 3, y: 0, w: 3, h: 2 },
];
let people: BuilderPeople;
let canEdit: boolean;
let assignReply: (body: Record<string, unknown>) => Response;
let posts: Array<Record<string, unknown>>;
const changed = vi.fn();

beforeEach(() => {
  posts = [];
  canEdit = true;
  changed.mockReset();
  people = {
    today: "2027-03-16",
    living: [{ roomId: "r2", memberId: "m1", name: "Fake Alex" }],
    upcoming: [],
    waiting: [{ memberId: "m2", name: "Fake Blake" }, { memberId: "m3", name: "Fake Casey" }],
  };
  assignReply = () => new Response(JSON.stringify({ id: "new" }), { status: 201 });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/housing/layout")) return new Response(JSON.stringify({ layout, spots, canEdit }));
    if (url === "/api/housing/assignments") {
      const body = JSON.parse(String(init?.body));
      posts.push(body);
      return assignReply(body);
    }
    return new Response("{}", { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); toast.error.mockReset(); });

async function openPeople() {
  render(<HouseBuilder orgId={ORG} rooms={rooms} onRoomsChanged={changed} people={canEdit ? people : undefined} />);
  fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
  fireEvent.click(screen.getByRole("button", { name: "People" }));
}

describe("placing people in beds", () => {
  it("shows faces, open beds and full rooms", async () => {
    await openPeople();
    expect(screen.getByRole("button", { name: "Room 101: 2 open beds." })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Room 102: Fake Alex. Full." })).toBeTruthy();
    expect(screen.getByText("People without a room (2)")).toBeTruthy();
  });

  it("puts a waiting person in a room from today", async () => {
    await openPeople();
    fireEvent.click(screen.getByRole("button", { name: /Fake Blake/ }));
    expect(screen.getByText("Now tap the room for Fake Blake. They move in today.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Room 101: 2 open beds\. Put Fake Blake here\./ }));
    await screen.findByText("Fake Blake is in Room 101 from today.");
    expect(posts).toEqual([{ orgId: ORG, roomId: "r1", memberId: "m2", moveIn: "2027-03-16", confirmedRent: null }]);
    expect(changed).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^Room 101: Fake Blake\. 1 open bed\./ })).toBeTruthy();
    expect(screen.getByText("People without a room (1)")).toBeTruthy();
  });

  it("won't put someone in a full room, and says so without asking the server", async () => {
    await openPeople();
    fireEvent.click(screen.getByRole("button", { name: /Fake Blake/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Room 102: Fake Alex\. Full\./ }));
    expect(await screen.findByText("Room 102 is full (1 bed). Pick another room.")).toBeTruthy();
    expect(posts).toEqual([]);
  });

  it("asks before a move changes rent, then keeps the old rent when chosen", async () => {
    assignReply = (body) => body.confirmedRent || body.rentAmount != null
      ? new Response(JSON.stringify({ id: "new" }), { status: 201 })
      : new Response(JSON.stringify({
        error: "Rent goes from $500 a month to $650 a month. Confirm the new rent or keep the old one.",
        rentChange: { from: { amount: 500, period: "monthly", fromRoom: true }, to: { amount: 650, period: "monthly", fromRoom: true }, message: "Rent goes from $500 a month to $650 a month." },
      }), { status: 409 });
    await openPeople();
    fireEvent.click(screen.getByRole("button", { name: /Fake Blake/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Room 101/ }));
    const choice = await screen.findByRole("group", { name: "Rent for this move" });
    expect(within(choice).getByText("Rent goes from $500 a month to $650 a month.")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(within(choice).getByRole("button", { name: "Keep the old rent" })));
    fireEvent.click(within(choice).getByRole("button", { name: "Keep the old rent" }));
    await screen.findByText("Fake Blake is in Room 101 from today.");
    expect(posts[1]).toMatchObject({ memberId: "m2", roomId: "r1", rentAmount: 500, rentPeriod: "monthly", confirmedRent: null });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("can use the new rent instead", async () => {
    assignReply = (body) => body.confirmedRent
      ? new Response(JSON.stringify({ id: "new" }), { status: 201 })
      : new Response(JSON.stringify({
        error: "Rent goes from $2,400 a semester to $650 a month. Confirm the new rent or keep the old one.",
        rentChange: { from: { amount: 2400, period: "semester", fromRoom: false }, to: { amount: 650, period: "monthly", fromRoom: true }, message: "Rent goes from $2,400 a semester to $650 a month." },
      }), { status: 409 });
    await openPeople();
    fireEvent.click(screen.getByRole("button", { name: /Fake Blake/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Room 101/ }));
    const choice = await screen.findByRole("group", { name: "Rent for this move" });
    fireEvent.click(within(choice).getByRole("button", { name: "Use the new rent" }));
    await screen.findByText("Fake Blake is in Room 101 from today.");
    expect(posts[1]).toMatchObject({
      confirmedRent: { from: { amount: 2400, period: "semester", fromRoom: false }, to: { amount: 650, period: "monthly", fromRoom: true } },
    });
  });

  it("asks again with the new amounts when the price changed between choosing a bed and confirming", async () => {
    const at = (amount: number) => ({ amount, period: "monthly", fromRoom: true });
    let price = 650;
    // The server saves only a confirmation of the rents as they are now.
    assignReply = (body) => JSON.stringify(body.confirmedRent) === JSON.stringify({ from: at(500), to: at(price) })
      ? new Response(JSON.stringify({ id: "new" }), { status: 201 })
      : new Response(JSON.stringify({
        error: `Rent goes from $500 a month to $${price} a month. Confirm the new rent or keep the old one.`,
        rentChange: { from: at(500), to: at(price), message: `Rent goes from $500 a month to $${price} a month.` },
      }), { status: 409 });
    await openPeople();
    fireEvent.click(screen.getByRole("button", { name: /Fake Blake/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Room 101/ }));
    await screen.findByText("Rent goes from $500 a month to $650 a month.");
    price = 800;
    fireEvent.click(screen.getByRole("button", { name: "Use the new rent" }));
    await screen.findByText("Rent goes from $500 a month to $800 a month.");
    expect(screen.getByText("The rent changed since you looked. Rent goes from $500 a month to $800 a month. Choose the rent to finish.")).toBeTruthy();
    expect(changed).not.toHaveBeenCalled();
    expect(screen.getByText("People without a room (2)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use the new rent" }));
    await screen.findByText("Fake Blake is in Room 101 from today.");
    expect(posts.map((p) => p.confirmedRent)).toEqual([null, { from: at(500), to: at(650) }, { from: at(500), to: at(800) }]);
  });

  it("passes on the server's refusal and leaves the person waiting", async () => {
    assignReply = () => new Response(JSON.stringify({ error: "This member already has a room for those dates. Set a move-out date on the other room first." }), { status: 409 });
    await openPeople();
    fireEvent.click(screen.getByRole("button", { name: /Fake Blake/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Room 101/ }));
    await screen.findByText(/^Fake Blake wasn't placed\. This member already has a room/);
    expect(screen.getByText("People without a room (2)")).toBeTruthy();
  });

  it("flags a room with more people than beds", async () => {
    people.living.push({ roomId: "r2", memberId: "m9", name: "Fake Drew" });
    await openPeople();
    expect(screen.getByRole("button", { name: "Room 102: Fake Alex, Fake Drew. Over by 1." })).toBeTruthy();
  });

  it("counts someone moving in later as a taken bed", async () => {
    people.upcoming = [{ roomId: "r1", memberId: "m7", name: "Fake Sam", moveIn: "Apr 1, 2027" }];
    await openPeople();
    expect(screen.getByRole("button", { name: "Room 101: 1 open bed. Fake Sam moves in Apr 1, 2027." })).toBeTruthy();
    people.upcoming.push({ roomId: "r1", memberId: "m8", name: "Fake Kai", moveIn: "Apr 2, 2027" });
  });

  it("won't place someone in a bed held for a later move-in", async () => {
    people.upcoming = [{ roomId: "r1", memberId: "m7", name: "Fake Sam", moveIn: "Apr 1, 2027" }, { roomId: "r1", memberId: "m8", name: "Fake Kai", moveIn: "Apr 2, 2027" }];
    await openPeople();
    fireEvent.click(screen.getByRole("button", { name: /Fake Blake/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Room 101: Full\./ }));
    expect(await screen.findByText("Room 101 is full (2 beds). Pick another room.")).toBeTruthy();
    expect(posts).toEqual([]);
  });

  it("keeps rooms reachable by keyboard before a person is picked, and focus after a save", async () => {
    await openPeople();
    const room = screen.getByRole("button", { name: /^Room 101/ }) as HTMLButtonElement;
    expect(room.disabled).toBe(false);
    expect(room.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(room);
    expect(posts).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Fake Blake" }));
    fireEvent.click(screen.getByRole("button", { name: /^Room 101/ }));
    await screen.findByText("Fake Blake is in Room 101 from today.");
    await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^Tap a person, then tap their room\./));
  });

  it("members never see names or the people tools", async () => {
    canEdit = false;
    render(<HouseBuilder orgId={ORG} rooms={rooms} onRoomsChanged={changed} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Floor 1/ }));
    expect(screen.queryByRole("button", { name: "People" })).toBeNull();
    expect(screen.queryByText(/Fake/)).toBeNull();
  });

  it("has no accessibility problems axe can find", async () => {
    await openPeople();
    fireEvent.click(screen.getByRole("button", { name: /Fake Blake/ }));
    const result = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false }, "target-size": { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });
});
