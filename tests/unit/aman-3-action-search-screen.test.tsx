// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
const access = { loading: false, perms: new Set<string>(["view_roster"]) };
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/hooks/use-org", () => ({ useOrg: () => ({ orgId: "o1" }) }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ can: (p: string) => access.perms.has(p), loading: access.loading }) }));

let failReads = false;
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => {
      const rows = table === "member_profiles" ? [{ id: "m1", full_name: "Riley Chen" }] : [{ id: "e1", title: "Spring formal", starts_at: "2027-03-04T23:00:00Z" }];
      const answer = failReads ? { data: null, error: { message: "timeout" } } : { data: rows, error: null };
      const chain: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok) };
      for (const m of ["select", "eq", "in", "order", "gte", "neq", "limit"]) chain[m] = () => chain;
      return chain;
    },
  }),
}));

let peopleResult: () => Promise<{ data: unknown; error: unknown }> = async () => ({ data: [{ id: "m1", full_name: "Riley Chen" }], error: null });
vi.mock("@/lib/supabase/paging", () => ({ fetchAllRows: () => peopleResult() }));

import { ActionSearch } from "@/components/layout/action-search";

function show(shortcuts = true) {
  return render(<ActionSearch shortcuts={shortcuts} orgType="fraternity" hasGreekMembership featureFlags={{ action_search: true }} />);
}

beforeEach(() => {
  push.mockReset();
  access.loading = false;
  access.perms = new Set(["view_roster"]);
  failReads = false;
  peopleResult = async () => ({ data: [{ id: "m1", full_name: "Riley Chen" }], error: null });
});
afterEach(() => cleanup());

describe("search dialog", () => {
  it("opens with the things you can do", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /search/i }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["DoMessage someone", "DoRequest reimbursement", "DoNew task"]);
  });

  it("finds a person and opens them with Enter", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /search/i }));
    const box = screen.getByRole("combobox");
    fireEvent.change(box, { target: { value: "riley" } });
    await waitFor(() => expect(screen.getAllByRole("option")[0].textContent).toContain("Riley Chen"));
    fireEvent.keyDown(box, { key: "Enter" });
    expect(push).toHaveBeenCalledWith("/roster/m1");
  });

  it("moves through results with the arrow keys", async () => {
    access.perms = new Set(["view_roster", "manage_payments"]);
    show();
    fireEvent.click(screen.getByRole("button", { name: /search/i }));
    const box = screen.getByRole("combobox");
    fireEvent.change(box, { target: { value: "dues" } });
    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThan(1);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(box.getAttribute("aria-activedescendant")).toBe(options[1].id);
  });

  it("opens with / when nobody is typing, but not while typing in a field", () => {
    render(<><input aria-label="Other field" /><ActionSearch orgType="fraternity" hasGreekMembership featureFlags={{ action_search: true }} /></>);
    fireEvent.keyDown(screen.getByLabelText("Other field"), { key: "/" });
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.keyDown(window, { key: "/" });
    expect(screen.getByRole("combobox")).toBeTruthy();
  });

  it("leaves the shortcut to the other copy when told to", () => {
    show(false);
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("shows only member things while permissions load", () => {
    access.loading = true;
    access.perms = new Set(["view_roster", "manage_payments", "manage_org_settings"]);
    show();
    fireEvent.click(screen.getByRole("button", { name: /search/i }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "admin" } });
    expect(screen.queryByText("Admin")).toBeNull();
  });

  it("says so when people and events can't load, still finds pages, and can try again", async () => {
    failReads = true;
    show();
    fireEvent.click(screen.getByRole("button", { name: /search/i }));
    expect(await screen.findByText("Couldn't load people and events. Pages and actions still work.", { selector: "span" })).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "events" } });
    expect(screen.getAllByRole("option").some((o) => o.textContent?.includes("Events"))).toBe(true);
    failReads = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "riley" } });
    await waitFor(() => expect(screen.getAllByRole("option")[0].textContent).toContain("Riley Chen"));
  });

  it("doesn't say nothing was found while people are still loading", async () => {
    let finish: (v: { data: unknown; error: unknown }) => void = () => {};
    peopleResult = () => new Promise((resolve) => { finish = resolve; });
    show();
    fireEvent.click(screen.getByRole("button", { name: /search/i }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "riley" } });
    expect(screen.queryByText(/Nothing found/)).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Loading people and events…");
    finish({ data: [{ id: "m1", full_name: "Riley Chen" }], error: null });
    await waitFor(() => expect(screen.getAllByRole("option")[0].textContent).toContain("Riley Chen"));
  });

  it("starts with the first result highlighted each time it opens", async () => {
    show();
    const button = screen.getByRole("button", { name: /search/i });
    fireEvent.click(button);
    const box = screen.getByRole("combobox");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(push).toHaveBeenCalledWith("/tasks");
    fireEvent.click(button);
    expect(screen.getByRole("combobox").getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[0].id);
  });

  it("never highlights past the end of a short list", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /search/i }));
    const box = screen.getByRole("combobox");
    fireEvent.change(box, { target: { value: "zzzz" } });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.change(box, { target: { value: "" } });
    expect(box.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[0].id);
  });

  it("says when nothing matches", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /search/i }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "zzzz" } });
    expect(await screen.findByText("Nothing found for “zzzz”.")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Nothing found for zzzz.");
  });
});
