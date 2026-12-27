// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SocialPage from "@/app/(app)/social/page";

const { sent } = vi.hoisted(() => ({ sent: { fail: true, uploads: [] as string[] } }));
let org = "org-1";
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/hooks/use-org", () => ({ useOrg: () => ({ orgId: org, role: "pr_chair", orgType: "fraternity" }) }));
vi.mock("@/components/social/active-photo-prompts", () => ({ ActivePhotoPrompts: () => null }));
vi.mock("@/lib/client/upload", () => ({
  sendWithProgress: async (_url: string, body: FormData) => {
    sent.uploads.push(String(body.get("org_id")));
    return sent.fail ? { ok: false, error: "The connection dropped. Try again." } : { ok: true, data: { storagePath: `${body.get("org_id")}/x.jpg` } };
  },
}));
let saved: Array<Record<string, unknown>>;
let loads: string[];
beforeEach(() => {
  saved = []; loads = []; org = "org-1";
  Object.assign(sent, { fail: true, uploads: [] });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") { saved.push(JSON.parse(String(init.body))); return Response.json({ id: "p" }, { status: 201 }); }
    if (url.startsWith("/api/photo-albums")) return Response.json([{ id: "A", title: "Formal", created_at: "2026-12-01" }, { id: "B", title: "Retreat", created_at: "2026-12-02" }]);
    if (url.startsWith("/api/photos?")) { loads.push(new URL(url, "https://t.test").searchParams.get("album_id")!); return Response.json({ photos: [], next: null, counts: { photos: 0, pending: 0, instagram: 0, approved: 0 } }); }
    return Response.json([]);
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("a photo that failed in one album is saved there when it is tried again from another", async () => {
  const { container, rerender } = render(<SocialPage />);
  fireEvent.click(await screen.findByRole("button", { name: /Formal/ }));
  const input = container.querySelector("input[type=file][multiple]")!;
  fireEvent.change(input, { target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] } });
  await screen.findByText("The connection dropped. Try again.");

  fireEvent.click(screen.getByText(/Back to albums/));
  fireEvent.click(await screen.findByRole("button", { name: /Retreat/ }));
  await waitFor(() => expect(loads.at(-1)).toBe("B"));
  // Even after switching to another chapter.
  org = "org-2";
  rerender(<SocialPage />);
  sent.fail = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again: a.jpg" }));
  await waitFor(() => expect(saved).toEqual([{ orgId: "org-1", albumId: "A", storagePath: "org-1/x.jpg" }]));
  expect(sent.uploads).toEqual(["org-1", "org-1"]);
});
