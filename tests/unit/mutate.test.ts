import { afterEach, describe, expect, it, vi } from "vitest";

const toastError = vi.fn();
const toastSuccess = vi.fn();
vi.mock("react-hot-toast", () => ({ default: { error: (m: string) => toastError(m), success: (m: string) => toastSuccess(m) } }));

import { errorFromBody, mutate } from "@/lib/client/mutate";

afterEach(() => {
  vi.unstubAllGlobals();
  toastError.mockReset();
  toastSuccess.mockReset();
});

describe("mutate", () => {
  it("shows the server's reason on failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Can't approve yet. Still needed: Emergency plan." }), { status: 422 })));
    const r = await mutate("/api/risk/checklists", { method: "PATCH", body: { id: "x" } });
    expect(r).toEqual({ ok: false, error: "Can't approve yet. Still needed: Emergency plan.", status: 422, data: { error: "Can't approve yet. Still needed: Emergency plan." } });
    expect(toastError).toHaveBeenCalledWith("Can't approve yet. Still needed: Emergency plan.");
  });

  it("toasts success and returns the body", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "1" }), { status: 200 })));
    const r = await mutate<{ id: string }>("/api/x", { body: {} }, { success: "Saved" });
    expect(r).toEqual({ ok: true, data: { id: "1" } });
    expect(toastSuccess).toHaveBeenCalledWith("Saved");
  });

  it("handles network errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    const r = await mutate("/api/x");
    expect(r.ok).toBe(false);
    expect(toastError).toHaveBeenCalledOnce();
  });

  it("falls back when the body has no message", () => {
    expect(errorFromBody(null, "Nope")).toBe("Nope");
    expect(errorFromBody({ message: "Why" }, "Nope")).toBe("Why");
  });
});
