// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "11111111-1111-4111-8111-111111111111";
vi.mock("@/hooks/use-org", () => ({ useOrg: () => ({ orgId: ORG, userId: "u1", role: "president", orgType: "fraternity", loading: false }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/standards" }));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import StandardsPage from "@/app/(app)/standards/page";
import { ConfirmProvider } from "@/components/ui";

const roster = [
  { id: "resp", full_name: "Fake Riley", membership_status: "active", role: "general_member" },
  { id: "adv", full_name: "Fake Advisor", membership_status: "alumni", role: "advisor" },
  { id: "sam", full_name: "Fake Sam", membership_status: "active", role: "general_member" },
];
let rosterFails = false;
let saves: Array<Record<string, unknown>>;
const theCase = {
  id: "c1", org_id: ORG, case_number: "2026-01", respondent_id: "resp", respondent_name: "Fake Riley", case_type: "conduct",
  description: "Test case", status: "open", sanctions: [], restorative_actions: [], panel_member_ids: [], created_at: "2026-12-01T00:00:00Z",
  named_member_ids: ["adv", "gone"],
};

beforeEach(() => {
  rosterFails = false;
  saves = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body));
      saves.push(body);
      return new Response(JSON.stringify({ ...theCase, named_member_ids: body.namedMemberIds }));
    }
    if (url.startsWith("/api/members")) return rosterFails ? new Response("{}", { status: 500 }) : new Response(JSON.stringify(roster));
    if (url.startsWith("/api/standards/cases")) return new Response(JSON.stringify([theCase]));
    return new Response(JSON.stringify([]));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function openPeople() {
  render(<ConfirmProvider><StandardsPage /></ConfirmProvider>);
  fireEvent.click((await screen.findAllByText(/2026-01|Fake Riley/))[0]);
  fireEvent.click(await screen.findByRole("button", { name: "Change people" }));
  return (await screen.findAllByRole("dialog")).at(-1)!;
}

describe("changing who a case names", () => {
  it("keeps everyone already named, whatever their status, when someone is added", async () => {
    const dialog = await openPeople();
    fireEvent.click(await within(dialog).findByRole("button", { name: /Fake Sam/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save people" }));
    await waitFor(() => expect(saves).toHaveLength(1));
    expect([...(saves[0].namedMemberIds as string[])].sort()).toEqual(["adv", "gone", "sam"]);
  });

  it("can't be saved when the roster didn't load", async () => {
    rosterFails = true;
    const dialog = await openPeople();
    expect(within(dialog).getByRole("alert").textContent).toMatch(/roster didn't load/);
    expect((within(dialog).getByRole("button", { name: "Save people" }) as HTMLButtonElement).disabled).toBe(true);
    expect(saves).toEqual([]);
  });
});
