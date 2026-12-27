// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ rpc: vi.fn(), inserted: vi.fn() }));

vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "test-chapter" }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/client", () => {
  const client = { rpc: async () => ({ data: [{ id: "org-1", name: "Test Chapter", primary_color: "#333" }], error: null }) };
  return { createClient: () => client };
});
vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: async () => ({
    rpc: db.rpc,
    from: () => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) q[m] = () => q;
      q.maybeSingle = async () => ({ data: { id: "org-1", name: "Test Chapter" }, error: null });
      q.insert = (row: unknown) => { db.inserted(row); return { select: () => ({ single: async () => ({ data: { id: "x" }, error: null }) }) }; };
      return q;
    },
  }),
}));
vi.mock("@/lib/rate-limit", () => ({ limitPublicRequest: () => null }));

import { POST } from "@/app/api/join/interest/route";
import Page from "@/app/join/[slug]/page";

const send = (body: object) => POST(new Request("http://t.test/api/join/interest", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => { db.rpc.mockReset(); db.inserted.mockReset(); db.rpc.mockResolvedValue({ data: "pnm-1", error: null }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("interest form route", () => {
  it("saves through the one function that matches an earlier sign-up", async () => {
    const res = await send({ inviteCode: "test-chapter", fullName: " Sam Lee ", email: "sam@school.test", smsConsent: true });
    expect(res.status).toBe(201);
    expect(db.inserted).not.toHaveBeenCalled();
    expect(db.rpc).toHaveBeenCalledWith("submit_pnm_interest", {
      p_org_id: "org-1",
      p_lead: expect.objectContaining({ full_name: "Sam Lee", email: "sam@school.test", communication_consent: true }),
    });
  });

  it("answers the same way for a new and a returning person", async () => {
    const res = await send({ inviteCode: "test-chapter", fullName: "Sam Lee" });
    expect(await res.json()).toEqual({ success: true, orgName: "Test Chapter" });
  });

  it("answers a failure with a plain sentence", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "relation pnm_leads exploded" } });
    const res = await send({ inviteCode: "test-chapter", fullName: "Sam Lee" });
    expect(res.status).toBe(500);
    expect((await res.json()).error).not.toContain("pnm_leads");
  });
});

describe("interest form page", () => {
  async function fillAndSend() {
    render(<Page />);
    fireEvent.change(await screen.findByLabelText(/full name/i), { target: { value: "Sam Lee" } });
    fireEvent.click(screen.getByRole("button", { name: /submit interest form/i }));
  }

  it.each([
    ["the server says no", async () => Response.json({ error: "This link is no longer valid" }, { status: 404 }), "This link is no longer valid"],
    ["the phone is offline", async () => { throw new TypeError("Failed to fetch"); }, "Check your connection and try again."],
  ])("says why on the page and keeps the answers when %s", async (_name, fetcher, reason) => {
    const popup = vi.fn();
    vi.stubGlobal("alert", popup);
    vi.stubGlobal("fetch", vi.fn(fetcher));
    await fillAndSend();
    expect((await screen.findByRole("alert")).textContent).toContain(reason);
    expect(popup).not.toHaveBeenCalled();
    expect((screen.getByLabelText(/full name/i) as HTMLInputElement).value).toBe("Sam Lee");
    await waitFor(() => expect(screen.getByRole("button", { name: /submit interest form/i })).toHaveProperty("disabled", false));
  });
});
