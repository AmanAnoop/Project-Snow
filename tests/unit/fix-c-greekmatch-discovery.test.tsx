// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => {
  const client = { auth: { getUser: async () => ({ data: { user: { id: "me" } } }) } };
  return { createClient: () => client };
});

import Page from "@/app/(app)/greekmatch/page";

const card = (id: string, name: string) => ({ user_id: id, display_name: name, photos: [], interests: [], bio: null });
let answer: () => Promise<Response>;
const posts: string[] = [];

beforeEach(() => {
  posts.length = 0;
  answer = async () => Response.json({ success: true });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/discover")) return Response.json({ myProfile: card("me", "Me"), candidates: [card("u1", "First Person"), card("u2", "Second Person")] });
    posts.push(JSON.parse(String(init?.body)).action);
    return answer();
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const like = async () => fireEvent.click(await screen.findByRole("button", { name: "Like" }));
const settle = () => new Promise((r) => setTimeout(r, 450));
const shown = (name: string) => screen.queryAllByText(new RegExp(name)).length > 0;

describe("answering a card", () => {
  it.each([
    ["the server refuses", async () => Response.json({ error: "no" }, { status: 500 })],
    ["the network drops", async () => { throw new TypeError("offline"); }],
  ])("keeps the card when %s", async (_why, failure) => {
    answer = failure;
    render(<Page />);
    await like();
    await settle();
    expect(shown("First Person")).toBe(true);
    expect(shown("Second Person")).toBe(false);
  });

  it("moves on once it is saved, and counts a double tap once", async () => {
    render(<Page />);
    await like();
    await like();
    await waitFor(() => expect(shown("Second Person")).toBe(true));
    expect(posts).toEqual(["like"]);
  });

  it("offers no Reset and no super like, which did nothing", async () => {
    render(<Page />);
    await screen.findByRole("button", { name: "Like" });
    expect(screen.queryByRole("button", { name: /reset|super like/i })).toBeNull();
  });
});
