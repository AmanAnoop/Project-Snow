// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const ORG = "11111111-1111-4111-8111-111111111111";
vi.mock("@/hooks/use-org", () => ({
  useOrg: () => ({ orgId: ORG, role: "treasurer", orgTimeZone: "America/Chicago" }),
}));
const mayDo = vi.hoisted(() => (permission: string) => ["manage_housing", "handle_repairs"].includes(permission));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ can: mayDo, loading: false, role: "treasurer" }) }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: toast }));

import { HousingClient } from "@/components/housing/housing-client";
import { ConfirmProvider } from "@/components/ui";

const housing = {
  today: "2027-03-16",
  rooms: [
    { id: "r1", room_number: "101", capacity: 1, floor: 1, monthly_rent: 500 },
    { id: "r2", room_number: "102", capacity: 1, floor: 1, monthly_rent: 650 },
  ],
  assignments: [{
    id: "old", room_id: "r1", member_id: "m1", move_in: "2027-01-01", move_out: "2027-03-15",
    rent_amount: null, rent_period: "monthly", rent_due_day: null, member_profiles: { full_name: "Fake Alex", user_id: null },
  }],
  maintenance: [], contacts: [], myMemberId: null,
};
let posts: Array<Record<string, unknown>>;
type Terms = { amount: number; period: string; fromRoom: boolean };
const monthly = (amount: number): Terms => ({ amount, period: "monthly", fromRoom: true });
/** The rents the server works out now; it saves only when the page confirms exactly these. */
let serverRents: { from: Terms; to: Terms } | null = null;

beforeEach(() => {
  posts = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/housing?")) return new Response(JSON.stringify(housing));
    if (url.startsWith("/api/members")) return new Response(JSON.stringify([{ id: "m1", full_name: "Fake Alex", membership_status: "active" }]));
    if (url === "/api/housing/assignments" && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      posts.push(body);
      if (serverRents && JSON.stringify(body.confirmedRent) !== JSON.stringify(serverRents)) {
        return new Response(JSON.stringify({ error: "Rent changes. Confirm the new rent or keep the old one.", rentChange: serverRents }), { status: 409 });
      }
      return new Response(JSON.stringify({ id: "new" }), { status: 201 });
    }
    return new Response(JSON.stringify({}));
  }));
});
afterEach(() => { serverRents = null; cleanup(); vi.unstubAllGlobals(); toast.success.mockReset(); toast.error.mockReset(); });

async function openAssignForRoom102() {
  render(<ConfirmProvider><HousingClient /></ConfirmProvider>);
  await screen.findByText(/#102|102/);
  const assignButtons = await screen.findAllByRole("button", { name: "Assign" });
  fireEvent.click(assignButtons[1]);
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Member"), { target: { value: "m1" } });
  return dialog;
}

describe("assigning someone who just left another room", () => {
  it("shows how rent changes and waits for a choice before saving", async () => {
    const dialog = await openAssignForRoom102();
    expect(within(dialog).getByText("Rent goes from $500 a month to $650 a month.", { selector: "p" })).toBeTruthy();
    const save = within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Use the new rent" }));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ roomId: "r2", memberId: "m1", rentAmount: null, confirmedRent: { from: monthly(500), to: monthly(650) } });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Member assigned"));
  });

  it("keeping the old rent fills it in and needs nothing more", async () => {
    const dialog = await openAssignForRoom102();
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep the old rent" }));
    expect(within(dialog).queryByText(/Rent goes from/)).toBeNull();
    expect((within(dialog).getByLabelText("Rent per month ($)") as HTMLInputElement).value).toBe("500");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ rentAmount: 500, confirmedRent: null });
  });

  it("changing the move-in date asks again", async () => {
    const dialog = await openAssignForRoom102();
    fireEvent.click(within(dialog).getByRole("button", { name: "Use the new rent" }));
    fireEvent.change(within(dialog).getByLabelText("Move-in"), { target: { value: "2027-03-20" } });
    expect((within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("asks when the server sees a move the page couldn't, then saves on the officer's word", async () => {
    serverRents = { from: { amount: 1200, period: "semester", fromRoom: true }, to: monthly(650) };
    housing.assignments[0].move_out = "2026-12-15";
    try {
      const dialog = await openAssignForRoom102();
      expect(within(dialog).queryByText(/Rent goes from/)).toBeNull();
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      await within(dialog).findByText("Rent goes from $1,200 a month, charged each semester to $650 a month.", { selector: "p" });
      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
      expect((within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
      expect(within(dialog).queryByRole("button", { name: "Keep the old rent" })).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Use the new rent" })));
      fireEvent.click(within(dialog).getByRole("button", { name: "Use the new rent" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(posts).toHaveLength(2));
      expect(posts[1]).toMatchObject({ confirmedRent: serverRents });
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Member assigned"));
    } finally {
      housing.assignments[0].move_out = "2027-03-15";
    }
  });

  it("shows the new amounts and asks again when a price changed during the review", async () => {
    serverRents = { from: monthly(500), to: monthly(800) };
    const dialog = await openAssignForRoom102();
    fireEvent.click(within(dialog).getByRole("button", { name: "Use the new rent" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await within(dialog).findByText("Rent goes from $500 a month to $800 a month.", { selector: "p" });
    expect(posts[0]).toMatchObject({ confirmedRent: { from: monthly(500), to: monthly(650) } });
    expect(toast.success).not.toHaveBeenCalled();
    expect((within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Use the new rent" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Member assigned"));
    expect(posts[1]).toMatchObject({ confirmedRent: serverRents });
  });

  it("buttons in the choice are at least 44 px tall", async () => {
    const dialog = await openAssignForRoom102();
    for (const name of ["Keep the old rent", "Use the new rent"]) {
      expect(within(dialog).getByRole("button", { name }).className).toMatch(/\bh-11\b/);
    }
  });
});
