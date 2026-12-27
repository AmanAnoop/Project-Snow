// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient } from "./02-fake-db";
import { POST } from "@/app/api/pnm/route";
import { QuickAddSheet } from "@/components/pnm/quick-add-sheet";

const db = createFakeDb();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient(db, "user"), createServiceClient: async () => fakeClient(db, "service") }));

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
    expect(sent).toEqual([{ orgId: "o1", fullName: "Sample Recruit", phone: "555 0100", communicationConsent: false, clientKey: expect.any(String) }]);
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

describe("retries and the full form", () => {
  it("keeps one key when the reply is lost, and a new one for the next person", async () => {
    const keys: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      keys.push(JSON.parse(String(init.body)).clientKey);
      if (keys.length === 1) throw new TypeError("network");
      return new Response("{}", { status: 201 });
    }));
    render(<QuickAddSheet orgId="o1" open onClose={() => {}} onAdded={() => {}} onMore={() => {}} />);
    const name = () => screen.getByLabelText(/name/i) as HTMLInputElement;
    const next = () => fireEvent.click(screen.getByRole("button", { name: "Add and next" }));
    fireEvent.change(name(), { target: { value: "A" } });
    next();
    await waitFor(() => expect((screen.getByRole("button", { name: "Add and next" }) as HTMLButtonElement).disabled).toBe(false));
    next();
    await waitFor(() => expect(name().value).toBe(""));
    fireEvent.change(name(), { target: { value: "B" } });
    next();
    await waitFor(() => expect(keys).toHaveLength(3));
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("hands the typed name and number to the full form", () => {
    const more = vi.fn();
    render(<QuickAddSheet orgId="o1" open onClose={() => {}} onAdded={() => {}} onMore={more} />);
    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: " Sample " } });
    fireEvent.change(screen.getByLabelText(/phone/i), { target: { value: "555" } });
    fireEvent.click(screen.getByRole("button", { name: "More details" }));
    expect(more).toHaveBeenCalledWith({ fullName: "Sample", phone: "555" });
  });
});

it("after a lost reply, More details and a full save make one recruit, with the details", async () => {
  db.tables = {};
  db.unique = { pnm_leads: ["id"] };
  let calls = 0;
  const route = (body: unknown) => POST(new Request("https://t.test/api/pnm", { method: "POST", body: JSON.stringify(body) }));
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const res = await route(JSON.parse(String(init.body)));
    // The first save arrives, but its reply is lost.
    if ((calls += 1) === 1) throw new TypeError("network");
    return res;
  }));
  const more = vi.fn();
  render(<QuickAddSheet orgId="o1" open onClose={() => {}} onAdded={() => {}} onMore={more} />);
  fireEvent.change(screen.getByLabelText(/name/i), { target: { value: "Sample" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await screen.findByRole("status");
  expect((screen.getByLabelText(/name/i) as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "More details" }));
  await waitFor(() => expect(more).toHaveBeenCalled());
  const draft = more.mock.calls[0][0] as { fullName: string; clientKey: string };
  await route({ orgId: "o1", fullName: draft.fullName, major: "Biology", clientKey: draft.clientKey, finish: true });
  expect(db.tables.pnm_leads).toHaveLength(1);
  expect(db.tables.pnm_leads[0]).toMatchObject({ full_name: "Sample", major: "Biology", status: "lead" });
});
