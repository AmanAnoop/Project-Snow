// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const who = vi.hoisted(() => ({ userId: "ana" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams("import=1"),
}));
vi.mock("@/hooks/use-org", () => ({
  useOrg: () => ({ orgId: "o1", userId: who.userId, role: "president", orgType: "fraternity", orgTimeZone: "America/Chicago", loading: false }),
}));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ loading: false, can: () => true }) }));
vi.mock("@/components/roster/member-table", () => ({ MemberTable: () => null }));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import RosterPage from "@/app/(app)/roster/page";
import { readLastImport, saveLastImport } from "@/components/roster/last-import";
import { ConfirmProvider } from "@/components/ui";

const undo = vi.fn();
beforeEach(() => {
  who.userId = "ana";
  window.localStorage.clear();
  undo.mockReset().mockResolvedValue(new Response(JSON.stringify({ undone: 12, kept: 0 })));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) =>
    (url.includes("/import/undo") ? undo(JSON.parse(String(init?.body))) : new Response(JSON.stringify([])))));
  saveLastImport("ana", "o1", { batchId: "batch-1", at: new Date().toISOString(), added: 12 });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const show = () => render(<ConfirmProvider><RosterPage /></ConfirmProvider>);

describe("undo last import on the roster", () => {
  it("isn't offered to another officer on the same device", async () => {
    who.userId = "ben";
    show();
    expect(await screen.findByRole("button", { name: "Import from CSV" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo last import" })).toBeNull();
  });

  it("says which import first, and does nothing when cancelled", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Undo last import" }));
    expect(await screen.findByText(/added 12 people/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText(/added 12 people/)).toBeNull());
    expect(undo).not.toHaveBeenCalled();
    expect(readLastImport("ana", "o1")?.batchId).toBe("batch-1");
  });

  it("undoes exactly that import, then stops offering it", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Undo last import" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo import" }));
    await waitFor(() => expect(undo).toHaveBeenCalledWith({ batchId: "batch-1" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Undo last import" })).toBeNull());
    expect(readLastImport("ana", "o1")).toBeNull();
  });
});
