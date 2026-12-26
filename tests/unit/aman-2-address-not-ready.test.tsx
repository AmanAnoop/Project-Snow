// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddressAutocomplete } from "@/components/location/address-autocomplete";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function type(text: string) {
  fireEvent.change(screen.getByLabelText("Location"), { target: { value: text } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
}

describe("address field", () => {
  it("says address search isn't turned on, and who can turn it on", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ suggestions: [], notReady: true })));
    render(<AddressAutocomplete label="Location" value="" onSelect={() => {}} />);
    await type("12 Main St");
    expect(screen.getByRole("status").textContent).toBe("Address search isn't turned on yet. Ask the TouseOS team to turn it on. You can type the address yourself.");
  });

  it("says so when search fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "Geocode failed" }, 502)));
    render(<AddressAutocomplete label="Location" value="" onSelect={() => {}} />);
    await type("12 Main St");
    expect(screen.getByRole("status").textContent).toMatch(/Couldn't search addresses just now/);
  });

  it("keeps a typed address when nothing was picked", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ suggestions: [], notReady: true })));
    const onSelect = vi.fn();
    render(<AddressAutocomplete label="Location" value="" onSelect={onSelect} />);
    await type("12 Main St ");
    fireEvent.blur(screen.getByLabelText("Location"));
    expect(onSelect).toHaveBeenCalledWith({ address: "12 Main St", venueName: "" });
  });

  it("doesn't report a change when the address is the same", async () => {
    const onSelect = vi.fn();
    render(<AddressAutocomplete label="Location" value="12 Main St" onSelect={onSelect} />);
    fireEvent.blur(screen.getByLabelText("Location"));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("still lets people pick a suggestion when search works", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ suggestions: [{ address: "12 Main St, Austin", placeName: "City Hall" }] })));
    const onSelect = vi.fn();
    render(<AddressAutocomplete label="Location" value="" onSelect={onSelect} />);
    await type("12 Main");
    fireEvent.mouseDown(screen.getByRole("button", { name: /City Hall/ }));
    expect(onSelect).toHaveBeenCalledWith({ address: "12 Main St, Austin", venueName: "City Hall" });
    expect(screen.queryByRole("status")).toBeNull();
  });
});
