// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const giving = vi.hoisted(() => vi.fn());
vi.mock("@/lib/finance-campaigns", () => ({ loadCampaignGiving: giving }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/hooks/use-org", () => ({ useOrg: () => ({ orgId: "o1", orgTimeZone: "America/Chicago" }) }));
import PhilanthropyPage from "@/app/(app)/philanthropy/page";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const listed = [{ id: "c1", title: "One", raised_amount: 5, goal_amount: 10 }];

it("shows the shared total, not one added up from the list on screen", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(listed))));
  giving.mockResolvedValue({ raised: 500, campaigns: [{ id: "c1", raised_amount: 500, goal_amount: 1000 }] });
  render(<PhilanthropyPage />);
  await waitFor(() => expect(screen.getByText(/\$500 raised total/)).toBeTruthy());
  expect(screen.getByText(/\$500 raised of \$1,000 goal/)).toBeTruthy();
});

it("shows no total rather than a wrong one when it can't be read", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(listed))));
  giving.mockRejectedValue(new Error("down"));
  render(<PhilanthropyPage />);
  await screen.findByText("One");
  await waitFor(() => expect(screen.getByText(/total unavailable/i)).toBeTruthy());
  expect(screen.queryByText(/raised total/)).toBeNull();
});
