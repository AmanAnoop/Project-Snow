// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => {
  const client = { auth: { getUser: async () => ({ data: { user: { id: "me" } } }) } };
  return { createClient: () => client };
});

import Page from "@/app/(app)/greekmatch/page";

const card = (id: string, name: string) => ({ user_id: id, display_name: name, photos: [], interests: [], bio: null });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the end of a page of people", () => {
  it("loads the next page before saying everyone has been seen", async () => {
    const pages = [[card("u1", "First Person")], [card("u2", "Second Person")], []];
    let asked = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/discover")
      ? Response.json({ myProfile: card("me", "Me"), candidates: pages[asked++] ?? [] })
      : Response.json({ success: true })));
    render(<Page />);
    fireEvent.click(await screen.findByRole("button", { name: "Pass" }));
    expect((await screen.findAllByText(/Second Person/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/seen everyone/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pass" }));
    expect(await screen.findByText(/seen everyone/i)).toBeTruthy();
    // Only after a third, empty page.
    expect(asked).toBe(3);
  });
});
