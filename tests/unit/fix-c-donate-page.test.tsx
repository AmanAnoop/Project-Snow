// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => [] as string[]);
const client = vi.hoisted(() => {
  const campaign = { id: "c1", title: "Sample drive", raised_amount: 250, goal_amount: 1000, is_active: true };
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: campaign }) };
  return { from: (table: string) => (reads.push(table), query) };
});
vi.mock("@/lib/supabase/client", () => ({ createClient: () => client }));
vi.mock("next/navigation", () => ({ useParams: () => ({ slug: "sample" }), useSearchParams: () => new URLSearchParams() }));
import DonatePage from "@/app/donate/[slug]/page";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("shows the public the total only, and never reads who gave", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  render(<DonatePage />);
  expect(await screen.findByText("$250")).toBeTruthy();
  expect(reads).toEqual(["philanthropy_campaigns"]);
});
