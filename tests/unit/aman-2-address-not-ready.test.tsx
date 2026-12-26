// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { AddressAutocomplete } from "@/components/location/address-autocomplete";

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } }) }));
vi.mock("@/lib/mapbox", () => ({ getMapboxToken: () => null }));
import { GET as geocode } from "@/app/api/locations/geocode/route";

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
    fireEvent.click(screen.getByRole("button", { name: /City Hall/ }));
    expect(onSelect).toHaveBeenCalledWith({ address: "12 Main St, Austin", venueName: "City Hall" });
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("saves a picked suggestion once, even when the field loses focus afterwards", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ suggestions: [{ address: "12 Main St, Austin", placeName: "City Hall" }] })));
    const onSelect = vi.fn();
    function Form() {
      const [address, setAddress] = useState("");
      return <AddressAutocomplete label="Location" value={address} onSelect={(p) => { onSelect(p); setAddress(p.address); }} />;
    }
    render(<Form />);
    await type("12 Main");
    fireEvent.click(screen.getByRole("button", { name: /City Hall/ }));
    fireEvent.blur(screen.getByLabelText("Location"));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("saves a cleared address as empty", () => {
    const onSelect = vi.fn();
    render(<AddressAutocomplete label="Location" value="12 Main St" onSelect={onSelect} />);
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "" } });
    fireEvent.blur(screen.getByLabelText("Location"));
    expect(onSelect).toHaveBeenCalledWith({ address: "", venueName: "" });
  });

  it("says so when the network fails, and drops old suggestions", async () => {
    let fail = false;
    vi.stubGlobal("fetch", vi.fn(async () => {
      if (fail) throw new TypeError("offline");
      return json({ suggestions: [{ address: "12 Main St, Austin", placeName: "City Hall" }] });
    }));
    render(<AddressAutocomplete label="Location" value="" onSelect={() => {}} />);
    await type("12 Main");
    expect(screen.getByRole("button", { name: /City Hall/ })).toBeTruthy();
    fail = true;
    await type("99 Elm");
    expect(screen.getByRole("status").textContent).toMatch(/Couldn't search addresses just now/);
    expect(screen.queryByRole("button", { name: /City Hall/ })).toBeNull();
  });

  it("ties the notice to the field for screen readers", () => {
    render(<AddressAutocomplete label="Location" value="" onSelect={() => {}} />);
    expect(screen.getByLabelText("Location").getAttribute("aria-describedby")).toBe(screen.getByRole("status").id);
  });
});

describe("address search route", () => {
  it("says search isn't set up when there's no map key", async () => {
    const res = await geocode(new Request("http://x/api/locations/geocode?q=12%20Main"));
    expect(await res.json()).toEqual({ suggestions: [], hint: "Mapbox not configured", notReady: true });
  });
});
