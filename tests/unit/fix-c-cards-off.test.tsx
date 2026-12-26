// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ canPay: false, campaign: { id: "c1", org_id: "org-1", title: "Food drive" } as null | Record<string, unknown> }));

vi.mock("next/navigation", () => ({ useParams: () => ({ slug: "food-drive" }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/supabase/client", () => {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq"]) q[m] = () => q;
  q.maybeSingle = async () => ({ data: state.campaign, error: null });
  const client = { from: () => q };
  return { createClient: () => client };
});
vi.mock("@/lib/supabase/server", () => {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq"]) q[m] = () => q;
  q.maybeSingle = async () => ({ data: state.campaign, error: null });
  return { createServiceClient: async () => ({ from: () => q }) };
});
vi.mock("@/lib/payments/switch", () => ({ loadCardPaymentStatus: async (orgId: string) => ({ canPay: orgId === "org-1" && state.canPay }) }));
vi.mock("@/lib/rate-limit", () => ({ limitPublicRequest: () => null }));

import { GET } from "@/app/donate/[slug]/card-status/route";
import DonatePage from "@/app/donate/[slug]/page";
import { DuesLink } from "@/components/dashboard/dues-link";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); state.canPay = false; });

const answer = (body: unknown, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => Response.json(body, { status })));

describe("public donation page", () => {
  it("offers no card button while card payments are off, and says so", async () => {
    answer({ canPay: false });
    render(<DonatePage />);
    expect(await screen.findByText("Card payments are off for this chapter right now.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /pay with card/i })).toBeNull();
  });

  it("offers it when they are on", async () => {
    answer({ canPay: true });
    render(<DonatePage />);
    expect(await screen.findByRole("button", { name: /pay with card/i })).toBeTruthy();
  });

  it("offers no card button when the check fails", async () => {
    answer({ error: "x" }, 500);
    render(<DonatePage />);
    await screen.findByText(/card payments are off/i);
    expect(screen.queryByRole("button", { name: /pay with card/i })).toBeNull();
  });

  it("asks about the chapter that owns the campaign", async () => {
    const ask = () => GET(new Request("http://t.test/donate/food-drive/card-status"), { params: Promise.resolve({ slug: "food-drive" }) });
    expect(await (await ask()).json()).toEqual({ canPay: false });
    state.canPay = true;
    expect(await (await ask()).json()).toEqual({ canPay: true });
  });
});

describe("Home's link to dues", () => {
  it.each([[true, "Pay now"], [false, "See dues"]])("when card payments are on=%s reads %s", async (canPay, label) => {
    answer({ canPay });
    render(<DuesLink orgId="org-1" payLabel="Pay now" />);
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/payments/status?org_id=org-1"));
    await waitFor(() => expect(screen.getByRole("link").textContent).toBe(label));
    expect(screen.getByRole("link").getAttribute("href")).toBe("/payments");
  });

  it("promises no payment when it can't tell", () => {
    answer({ canPay: true });
    render(<DuesLink payLabel="Pay dues" />);
    expect(screen.getByRole("link").textContent).toBe("See dues");
    expect(fetch).not.toHaveBeenCalled();
  });
});
