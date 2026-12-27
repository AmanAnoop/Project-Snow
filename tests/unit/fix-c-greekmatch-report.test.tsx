// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => {
  const client = { auth: { getUser: async () => ({ data: { user: { id: "me" } } }) } };
  return { createClient: () => client };
});

import Page from "@/app/(app)/greekmatch/page";

const person = { id: "p1", user_id: "u2", display_name: "Sample Person", photos: [], interests: [], bio: null };
const posts: Array<Record<string, unknown>> = [];
let status = 200;
const popup = vi.fn(() => "typed in a pop-up");

beforeEach(() => {
  posts.length = 0;
  status = 200;
  vi.stubGlobal("prompt", popup);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/discover")) return Response.json({ myProfile: { ...person, user_id: "me" }, candidates: [person] });
    posts.push(JSON.parse(String(init?.body)));
    return Response.json({}, { status });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function openReport() {
  render(<Page />);
  fireEvent.click(await screen.findByRole("button", { name: "Report" }));
  return screen.findByLabelText(/what happened/i);
}

describe("reporting a GreekMatch profile", () => {
  it("asks on the page and sends what was typed", async () => {
    fireEvent.change(await openReport(), { target: { value: "  Rude messages  " } });
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    await waitFor(() => expect(posts).toEqual([{ targetUserId: "u2", action: "report", reportReason: "Rude messages" }]));
    expect(popup).not.toHaveBeenCalled();
  });

  it("sends nothing when cancelled", async () => {
    await openReport();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByLabelText(/what happened/i)).toBeNull());
    expect(posts).toEqual([]);
  });

  it("keeps the words and says so when it fails", async () => {
    status = 500;
    const box = await openReport();
    fireEvent.change(box, { target: { value: "Rude messages" } });
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/try again/i);
    expect((box as HTMLTextAreaElement).value).toBe("Rude messages");
  });
});
