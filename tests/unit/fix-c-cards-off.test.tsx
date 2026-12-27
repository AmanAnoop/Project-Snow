// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ canPay: false, held: null as null | Map<string, (data: unknown) => void>, slug: "food-drive", campaign: { id: "c1", org_id: "org-1", title: "Food drive" } as null | Record<string, unknown> }));

vi.mock("next/navigation", () => ({ useParams: () => ({ slug: state.slug }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/supabase/client", () => {
  const q: Record<string, unknown> = {};
  let slug = "";
  q.select = () => q;
  q.eq = (column: string, value: string) => { if (column === "public_page_slug") slug = value; return q; };
  // With `held`, each campaign lookup waits until the test answers it.
  q.maybeSingle = () => {
    const asked = slug;
    if (!state.held) return Promise.resolve({ data: state.campaign, error: null });
    return new Promise((resolve) => state.held!.set(asked, (data) => resolve({ data, error: null })));
  };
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

afterEach(() => { cleanup(); vi.unstubAllGlobals(); state.canPay = false; state.slug = "food-drive"; state.held = null; });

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

/** The first lookup says cards are on; what the next one does is up to the test. */
function onThen(next: () => Promise<Response>) {
  let calls = 0;
  vi.stubGlobal("fetch", vi.fn(() => (calls++ === 0 ? Promise.resolve(Response.json({ canPay: true })) : next())));
}

describe.each([
  ["is still loading", () => new Promise<Response>(() => {})],
  ["fails", async () => { throw new Error("offline"); }],
  ["is refused", async () => Response.json({}, { status: 500 })],
])("moving on from a chapter that takes cards, while the next lookup %s", (_name, next) => {
  it("Home reads See dues", async () => {
    onThen(next);
    const view = render(<DuesLink orgId="org-1" payLabel="Pay now" />);
    await waitFor(() => expect(screen.getByRole("link").textContent).toBe("Pay now"));
    view.rerender(<DuesLink orgId="org-2" payLabel="Pay now" />);
    expect(screen.getByRole("link").textContent).toBe("See dues");
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByRole("link").textContent).toBe("See dues");
  });

  it("the donation page offers no card button", async () => {
    onThen(next);
    const view = render(<DonatePage />);
    await screen.findByRole("button", { name: /pay with card/i });
    state.slug = "other-drive";
    view.rerender(<DonatePage />);
    expect(screen.queryByRole("button", { name: /pay with card/i })).toBeNull();
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("button", { name: /pay with card/i })).toBeNull();
  });
});

describe("moving to another campaign, with answers arriving late", () => {
  const first = { id: "c1", title: "Food drive" };
  const second = { id: "c2", title: "Book drive" };
  const arrive = (slug: string, data: unknown) => act(async () => { state.held!.get(slug)!(data); });
  const gifts = () => screen.queryAllByRole("button", { name: /pay with card|record cash/i });

  async function move() {
    state.held = new Map();
    // Card status answers at once for both campaigns.
    answer({ canPay: true });
    const view = render(<DonatePage />);
    return async () => {
      state.slug = "book-drive";
      await act(async () => { view.rerender(<DonatePage />); });
    };
  }

  it("offers nothing for the old campaign while the new one is still loading", async () => {
    const next = await move();
    await arrive("food-drive", first);
    expect(gifts()).toHaveLength(2);
    await next();
    expect(screen.queryByText("Food drive")).toBeNull();
    expect(gifts()).toHaveLength(0);
    await arrive("book-drive", second);
    expect(screen.getByText("Book drive")).toBeTruthy();
    expect(gifts()).toHaveLength(2);
  });

  it("ignores the old campaign when it answers last", async () => {
    const next = await move();
    await next();
    await arrive("book-drive", second);
    await arrive("food-drive", first);
    expect(screen.getByText("Book drive")).toBeTruthy();
    expect(screen.queryByText("Food drive")).toBeNull();
  });

  it("does not put a late cash gift's total on the new campaign", async () => {
    const next = await move();
    await arrive("food-drive", first);
    let save: (res: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn((url: string) => url === "/api/philanthropy/donate"
      ? new Promise<Response>((resolve) => { save = resolve; })
      : Promise.resolve(Response.json({ canPay: true }))));
    fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: /record cash/i }));
    await next();
    await arrive("book-drive", second);
    await act(async () => { save(Response.json({ raisedAmount: 999 })); });
    expect(screen.getByText("Book drive")).toBeTruthy();
    expect(screen.queryByText("$999")).toBeNull();
  });
});
