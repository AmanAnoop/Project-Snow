// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatRate, mileageAmount, milesProblem, parseMiles, ReimbursementSheet } from "@/components/reimbursements/reimbursement-sheet";

const ORG = "11111111-1111-4111-8111-111111111111";
let now = 1_000_000;
const wait = (ms = 1000) => { now += ms; };
let posts: Array<Record<string, unknown>>;

beforeEach(() => {
  now = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  posts = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    posts.push(JSON.parse(String(init?.body ?? "{}")));
    return new Response(JSON.stringify({ id: "r1" }), { status: 201 });
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const tap = (name: string) => { fireEvent.click(screen.getByRole("button", { name })); wait(); };
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const upload = vi.fn(async () => ({ ok: true as const, path: `${ORG}/receipts/a.jpg` }));
const sheet = (rate: number | null) =>
  render(<ReimbursementSheet open onClose={() => {}} orgId={ORG} upload={upload} onSent={vi.fn()} mileageRate={rate} />);

describe("gas by miles (#300)", () => {
  it("works out the amount from miles at the chapter's rate, to the cent", () => {
    expect(parseMiles("120")).toBe(120);
    expect(parseMiles("12.5")).toBe(12.5);
    expect(parseMiles("1,200")).toBe(1200);
    expect(parseMiles("0")).toBeNull();
    expect(parseMiles("12.55")).toBeNull();
    expect(parseMiles("6000")).toBeNull();
    expect(mileageAmount(120, 0.67)).toBe("80.40");
    expect(mileageAmount(12.5, 0.655)).toBe("8.19");
    expect(mileageAmount(1, 0.575)).toBe("0.58");
    expect(mileageAmount(1.8, 0.575)).toBe("1.04");
    expect(parseMiles("12,5")).toBeNull();
    expect(parseMiles(" 120 ")).toBe(120);
    expect(parseMiles("12 0")).toBeNull();
    expect(milesProblem("12,5")).toBe("Use a dot for tenths, like 12.5.");
    expect(formatRate(0.655)).toBe("$0.655");
    expect(formatRate(0.67)).toBe("$0.67");
  });

  it("never rounds a half cent down, for every rate a chapter might use", () => {
    for (const rate of [0.565, 0.575, 0.585, 0.625, 0.655, 0.67, 0.725]) {
      const r = Math.round(rate * 1000);
      for (let tenths = 1; tenths <= 50000; tenths += 7) {
        const exact = Math.floor((tenths * r + 50) / 100);
        expect(mileageAmount(tenths / 10, rate)).toBe((exact / 100).toFixed(2));
      }
    }
  });

  it("keeps the kind of expense as transportation while paying for miles, and gives it back after", () => {
    sheet(0.67);
    tap("I'll add the receipt later");
    fireEvent.change(screen.getByLabelText("Kind of expense"), { target: { value: "Decorations" } });
    fireEvent.click(screen.getByLabelText(/Pay me for miles driven/));
    expect(screen.queryByLabelText("Kind of expense")).toBeNull();
    fireEvent.click(screen.getByLabelText(/Pay me for miles driven/));
    expect((screen.getByLabelText("Kind of expense") as HTMLSelectElement).value).toBe("Decorations");
  });

  it("isn't offered until the chapter sets a rate", () => {
    sheet(null);
    tap("I'll add the receipt later");
    expect(screen.queryByLabelText(/Pay me for miles driven/)).toBeNull();
    expect(screen.getByLabelText("Amount")).toBeTruthy();
  });

  it("asks for miles, shows the amount, and sends that amount as transportation", async () => {
    sheet(0.67);
    tap("I'll add the receipt later");
    fireEvent.click(screen.getByLabelText("Pay me for miles driven ($0.67 a mile)"));
    expect(screen.queryByLabelText("Amount")).toBeNull();
    type("Miles driven", "120");
    expect(screen.getByText("That's $80.40.")).toBeTruthy();
    type("What was it for?", "Drive to the philanthropy event");
    tap("Next");
    expect(screen.getByText("$80.40")).toBeTruthy();
    expect(screen.getByText("120 miles at $0.67 a mile")).toBeTruthy();
    tap("Send request");
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      amount: "80.40",
      category: "Transportation",
      description: "Drive to the philanthropy event (120 miles at $0.67 a mile)",
    });
  });

  it("says what's wrong with the miles in plain words", () => {
    sheet(0.67);
    tap("I'll add the receipt later");
    fireEvent.click(screen.getByLabelText(/Pay me for miles driven/));
    type("Miles driven", "lots");
    type("What was it for?", "Drive");
    tap("Next");
    expect(screen.getByRole("alert").textContent).toBe("Enter whole miles or tenths, like 120 or 12.5.");
  });

  it("hands the worked-out gas amount to the full form, saying how it was worked out", async () => {
    const { fullFormFromSheet } = await import("@/components/reimbursements/reimbursement-sheet");
    const v = { file: null, later: true, amount: "", description: "Drive to regionals", category: "Food & catering", eventId: "", byMiles: true, miles: "120" };
    expect(fullFormFromSheet(v, 0.67).form).toMatchObject({ amount: "80.40", category: "Transportation", description: "Drive to regionals (120 miles at $0.67 a mile)" });
    expect(fullFormFromSheet({ ...v, miles: "12 0" }, 0.67).form.amount).toBe("");
    // No rate set: the miles choice isn't offered, so it's an ordinary amount.
    expect(fullFormFromSheet({ ...v, amount: "9" }, null).form).toMatchObject({ amount: "9", category: "Food & catering" });
  });
});
