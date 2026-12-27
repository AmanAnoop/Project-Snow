// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuickAddSheet } from "@/components/pnm/quick-add-sheet";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup() {
  const sent: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => (sent.push(JSON.parse(String(init.body))), new Response("{}", { status: 201 }))));
  const calls = { added: vi.fn(), closed: vi.fn() };
  render(<QuickAddSheet orgId="o1" open onClose={calls.closed} onAdded={calls.added} onMore={() => {}} />);
  const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  return { sent, calls, type };
}

describe("adding a recruit quickly", () => {
  it("needs only a name, and never counts a number as consent to text", async () => {
    const { sent, calls, type } = setup();
    type(/name/i, "  Sample Recruit ");
    type(/phone/i, "555 0100");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(calls.closed).toHaveBeenCalled());
    expect(sent).toEqual([{ orgId: "o1", fullName: "Sample Recruit", phone: "555 0100", communicationConsent: false }]);
    expect(calls.added).toHaveBeenCalledTimes(1);
  });

  it("can stay open for the next person, cleared", async () => {
    const { calls, type } = setup();
    type(/name/i, "A");
    fireEvent.click(screen.getByRole("button", { name: "Add and next" }));
    await waitFor(() => expect((screen.getByLabelText(/name/i) as HTMLInputElement).value).toBe(""));
    expect(calls.closed).not.toHaveBeenCalled();
  });

  it("adds once when tapped twice", async () => {
    const { sent, type, calls } = setup();
    type(/name/i, "A");
    const add = screen.getByRole("button", { name: "Add" });
    fireEvent.click(add);
    fireEvent.click(add);
    await waitFor(() => expect(calls.closed).toHaveBeenCalled());
    expect(sent).toHaveLength(1);
  });

  it("adds nobody without a name", () => {
    const { sent } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(sent).toEqual([]);
  });
});
