// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: toasts }));
import { GiftReceipts } from "@/app/(app)/philanthropy/receipts/gift-receipts";

const gift = { id: "g1", donorName: "Sample Donor", donorEmail: null, amount: 25, receipt: { subject: "Receipt", text: "Thank you, Sample Donor." } };
beforeEach(() => {
  toasts.success.mockClear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ on: true, gifts: [gift] }))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function copyWith(clipboard: unknown) {
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
  render(<GiftReceipts orgId="o1" />);
  fireEvent.click(await screen.findByRole("button", { name: "Receipt" }));
  fireEvent.click(screen.getByRole("button", { name: "Copy" }));
}

it("says copied only once the text is on the clipboard", async () => {
  let done = () => {};
  await copyWith({ writeText: () => new Promise<void>((resolve) => { done = resolve; }) });
  expect(toasts.success).not.toHaveBeenCalled();
  done();
  await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Receipt copied"));
});

it.each([["refused", { writeText: async () => { throw new Error("denied"); } }], ["missing", undefined]])(
  "keeps the receipt open to copy by hand when the clipboard is %s",
  async (_case, clipboard) => {
    await copyWith(clipboard);
    const box = (await screen.findByLabelText(/copy it by hand/i)) as HTMLTextAreaElement;
    expect(box.value).toBe("Receipt\n\nThank you, Sample Donor.");
    expect(toasts.success).not.toHaveBeenCalled();
  },
);
