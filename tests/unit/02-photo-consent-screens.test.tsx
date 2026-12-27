// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DoNotPostPanel } from "@/components/social/do-not-post-panel";
import { PhotoPeopleDialog } from "@/components/social/photo-people-dialog";
import type { Photo } from "@/types";

const { toast } = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("react-hot-toast", () => ({ default: toast }));
let calls: Array<{ url: string; method: string; body: unknown }>;
let answer: (url: string, method: string) => { status?: number; body: unknown };
beforeEach(() => {
  calls = [];
  vi.clearAllMocks();
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    const { status = 200, body } = answer(url, init?.method ?? "GET");
    return new Response(JSON.stringify(body), { status });
  });
});
afterEach(cleanup);
const members = [{ id: "a", full_name: "Al Ames" }, { id: "b", full_name: "Bo Bell" }];

it("tells the officer when adding a person holds the photo back", async () => {
  answer = (url, method) => url.startsWith("/api/members") ? { body: members } : method === "PUT" ? { body: { status: "do_not_post" } } : { body: [] };
  const onStatus = vi.fn();
  const onClose = vi.fn();
  render(<PhotoPeopleDialog orgId="o" photo={{ id: "p", status: "approved" } as Photo} onStatus={onStatus} onClose={onClose} />);
  fireEvent.click(await screen.findByRole("button", { name: /Bo Bell/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(calls.filter((c) => c.method === "PUT").map((c) => c.body)).toEqual([{ photoId: "p", memberId: "b", inPhoto: true }]);
  expect(onStatus).toHaveBeenCalledWith("p", "do_not_post");
  expect(toast).toHaveBeenCalledWith(expect.stringContaining("asked not to be posted"));
});

it("keeps the dialog open and says why when a person can't be added", async () => {
  answer = (url, method) => url.startsWith("/api/members") ? { body: members } : method === "PUT" ? { status: 403, body: { error: "You can only say that you are in this photo yourself." } } : { body: [] };
  const onClose = vi.fn();
  render(<PhotoPeopleDialog orgId="o" photo={{ id: "p", status: "approved" } as Photo} onStatus={vi.fn()} onClose={onClose} />);
  fireEvent.click(await screen.findByRole("button", { name: /Bo Bell/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("You can only say that you are in this photo yourself."));
  expect(onClose).not.toHaveBeenCalled();
});

it("shows a member only their own choice, and reviewers the list", async () => {
  answer = () => ({ body: { mine: true, canManage: false, people: [] } });
  const { unmount } = render(<DoNotPostPanel orgId="o" />);
  await waitFor(() => expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(true));
  expect(screen.queryByText("People who asked not to be posted")).toBeNull();
  unmount();
  answer = () => ({ body: { mine: false, canManage: true, people: [{ memberId: "a", name: "Al Ames", byThemselves: true }, { memberId: "b", name: "Bo Bell", byThemselves: false }] } });
  render(<DoNotPostPanel orgId="o" />);
  expect(await screen.findByText("Their own choice")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Remove" })).toHaveLength(1);
});

it("puts the box back when a choice isn't saved", async () => {
  answer = (_url, method) => method === "POST" ? { status: 500, body: {} } : { body: { mine: false, canManage: false, people: [] } };
  render(<DoNotPostPanel orgId="o" />);
  const box = screen.getByRole("checkbox") as HTMLInputElement;
  await waitFor(() => expect(box.disabled).toBe(false));
  fireEvent.click(box);
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Your choice wasn't saved. Try again."));
  expect(box.checked).toBe(false);
});
