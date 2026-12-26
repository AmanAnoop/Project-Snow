// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import axe from "axe-core";
import { amountProblem, parseAmount, ReimbursementSheet, type UploadResult } from "@/components/reimbursements/reimbursement-sheet";
import { ReimbursementTracker, trackerSteps } from "@/components/reimbursements/reimbursement-tracker";
import type { Reimbursement } from "@/types";

const ORG = "11111111-1111-4111-8111-111111111111";
let now = 1_000_000;
const wait = (ms = 1000) => { now += ms; };
let posts: Array<Record<string, unknown>>;
let reply: () => Response | Promise<Response>;
let upload: ReturnType<typeof vi.fn<(file: File) => Promise<UploadResult>>>;

beforeEach(() => {
  now = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  posts = [];
  reply = () => new Response(JSON.stringify({ id: "r1" }), { status: 201 });
  upload = vi.fn(async () => ({ ok: true as const, path: `${ORG}/receipts/abc.jpg` }));
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    posts.push(JSON.parse(String(init?.body ?? "{}")));
    return reply();
  }));
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:receipt", revokeObjectURL: () => {} }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const tap = (name: string) => { fireEvent.click(screen.getByRole("button", { name })); wait(); };
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const photo = () => new File([new Uint8Array([0xff, 0xd8, 0xff])], "receipt.jpg", { type: "image/jpeg" });
const pick = (file: File) => fireEvent.change(document.getElementById("reimb-sheet-photo")!, { target: { files: [file] } });

function Harness({ onSent = vi.fn() }) {
  const [open, setOpen] = useState(true);
  return open
    ? <ReimbursementSheet open onClose={() => setOpen(false)} orgId={ORG} upload={upload} onSent={onSent} />
    : <p>closed</p>;
}

describe("asking for money back in three steps (#294)", () => {
  it("is photo, amount, then a last look, and sends once it's saved", async () => {
    const onSent = vi.fn();
    render(<Harness onSent={onSent} />);
    expect(screen.getByText("1 of 3")).toBeTruthy();
    pick(photo());
    expect(screen.getByAltText("Your receipt")).toBeTruthy();
    tap("Next");
    type("Amount", "$24.50");
    type("What was it for?", " Pizza for chapter meeting ");
    tap("Next");
    expect(screen.getByText("Send it to the treasurer?")).toBeTruthy();
    expect(screen.getByText("$24.50")).toBeTruthy();
    expect(posts).toHaveLength(0);
    tap("Send request");
    await waitFor(() => expect(screen.getByText("closed")).toBeTruthy());
    expect(upload).toHaveBeenCalledTimes(1);
    expect(posts).toEqual([{ orgId: ORG, amount: "24.50", category: "Food & catering", description: "Pizza for chapter meeting", eventId: null, receiptUrl: `${ORG}/receipts/abc.jpg` }]);
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it("asks for the receipt but lets it come later, and says it can't be approved until then", async () => {
    render(<Harness />);
    tap("Next");
    expect(screen.getByRole("alert").textContent).toMatch(/Add a photo of the receipt/);
    tap("I'll add the receipt later");
    type("Amount", "12");
    type("What was it for?", "Cups");
    tap("Next");
    expect(screen.getByText(/Nobody can approve it until you add one/)).toBeTruthy();
    tap("Send request");
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].receiptUrl).toBeNull();
    expect(upload).not.toHaveBeenCalled();
  });

  it("says what's wrong with the amount in plain words", () => {
    expect(amountProblem("")).toBe("Enter the amount, like 24.50.");
    expect(amountProblem("0")).toBe("Enter the amount, like 24.50.");
    expect(amountProblem("12.345")).toBe("Enter the amount, like 24.50.");
    expect(amountProblem("1,200.00")).toBeUndefined();
    expect(amountProblem("250000")).toMatch(/more than one request/);
    expect(amountProblem("12,50")).toBe("Use a dot for cents, like 12.50.");
    expect(amountProblem("1,2,3")).toBe("Enter the amount, like 24.50.");
    expect(parseAmount("1,200.50")).toBe("1200.50");
    expect(parseAmount("$ 24.5")).toBe("24.5");
    expect(parseAmount(".50")).toBe("0.50");
    expect(parseAmount("12,50")).toBeNull();
  });

  it("refuses a file that isn't a photo or a PDF, or is too big", () => {
    render(<Harness />);
    pick(new File(["x"], "notes.txt", { type: "text/plain" }));
    tap("Next");
    expect(screen.getByRole("alert").textContent).toBe("Use a JPG, PNG or WebP photo, or a PDF.");
    pick(new File(["x"], "IMG_1.heic", { type: "image/heic" }));
    tap("Next");
    expect(screen.getByRole("alert").textContent).toBe("Use a JPG, PNG or WebP photo, or a PDF.");
    const big = photo();
    Object.defineProperty(big, "size", { value: 11 * 1024 * 1024 });
    pick(big);
    tap("Next");
    expect(screen.getByRole("alert").textContent).toMatch(/over 10 MB/);
  });

  it("doesn't upload the receipt twice when sending is tried again", async () => {
    let first = true;
    reply = () => {
      if (first) { first = false; return new Response(JSON.stringify({ error: "boom" }), { status: 500 }); }
      return new Response(JSON.stringify({ id: "r1" }), { status: 201 });
    };
    render(<Harness />);
    pick(photo());
    tap("Next");
    type("Amount", "5");
    type("What was it for?", "Ice");
    tap("Next");
    tap("Send request");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("The request wasn't sent. Try again."));
    tap("Send request");
    await waitFor(() => expect(screen.getByText("closed")).toBeTruthy());
    expect(upload).toHaveBeenCalledTimes(1);
    expect(posts).toHaveLength(2);
  });

  it("stays open with the reason when the upload fails, and sends nothing", async () => {
    upload = vi.fn(async () => ({ ok: false as const, error: "The receipt could not be saved." }));
    render(<Harness />);
    pick(photo());
    tap("Next");
    type("Amount", "5");
    type("What was it for?", "Ice");
    tap("Next");
    tap("Send request");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("The receipt could not be saved."));
    expect(posts).toHaveLength(0);
  });

  it("doesn't say sent when the connection drops, and says to check first", async () => {
    reply = () => { throw new TypeError("Failed to fetch"); };
    const onSent = vi.fn();
    render(<Harness onSent={onSent} />);
    tap("I'll add the receipt later");
    type("Amount", "5");
    type("What was it for?", "Ice");
    tap("Next");
    tap("Send request");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Check your requests before sending again/));
    expect(onSent).not.toHaveBeenCalled();
  });

  it("when a timeout leaves it unclear, says so and reloads the list to check", async () => {
    reply = () => new Response("<html>Gateway timeout</html>", { status: 504 });
    const onUnclear = vi.fn();
    render(<ReimbursementSheet open onClose={() => {}} orgId={ORG} upload={upload} onSent={vi.fn()} onUnclear={onUnclear} />);
    tap("I'll add the receipt later");
    type("Amount", "5");
    type("What was it for?", "Ice");
    tap("Next");
    tap("Send request");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Couldn't tell if it went through. Check your requests before sending again."));
    expect(onUnclear).toHaveBeenCalledTimes(1);
  });

  it("can put the request on an event, so its budget lines can be used", async () => {
    render(<ReimbursementSheet open onClose={() => {}} orgId={ORG} upload={upload} onSent={vi.fn()} events={[{ id: "ev1", title: "Formal" }]} />);
    tap("I'll add the receipt later");
    type("Amount", "40");
    type("What was it for?", "Flowers");
    fireEvent.change(screen.getByLabelText("For an event? (optional)"), { target: { value: "ev1" } });
    tap("Next");
    expect(screen.getByText(/Food & catering · Formal/)).toBeTruthy();
    tap("Send request");
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].eventId).toBe("ev1");
  });

  it("shows where keyboard focus is on the photo picker", () => {
    render(<Harness />);
    const input = document.getElementById("reimb-sheet-photo")!;
    const label = screen.getByText("Take or choose a photo").closest("label")!;
    expect(input.className).toContain("peer");
    expect(input.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(label.className).toContain("peer-focus-visible:outline");
  });

  it("has no accessibility problems on any step", async () => {
    render(<Harness />);
    const check = async () => expect((await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);
    await check();
    pick(photo());
    tap("Next");
    await check();
    type("Amount", "5");
    type("What was it for?", "Ice");
    tap("Next");
    await check();
  });
});

const base: Reimbursement = {
  id: "r1", org_id: ORG, submitted_by: "u1", submitted_by_name: "Alex", event_id: null, amount: 24.5,
  category: "Other", description: "Pizza", receipt_url: "x", status: "submitted", reviewed_by: null,
  reviewed_at: null, rejection_reason: null, created_at: "2026-12-20T15:00:00Z",
};

describe("tracked like a package (#294)", () => {
  it("shows sent, then approved, then paid", () => {
    expect(trackerSteps(base).reached).toBe(0);
    expect(trackerSteps({ ...base, status: "approved", treasurer_approved_at: "2026-12-21T15:00:00Z" }).reached).toBe(1);
    const paid = trackerSteps({ ...base, status: "paid", treasurer_approved_at: "2026-12-21T15:00:00Z", paid_at: "2026-12-22T15:00:00Z" });
    expect(paid.reached).toBe(2);
    expect(paid.steps[2].at).toBe("2026-12-22T15:00:00Z");
  });

  it("marks the step it's at for screen readers", () => {
    render(<ReimbursementTracker r={{ ...base, status: "approved", president_approved_at: "2026-12-21T15:00:00Z" }} />);
    const current = screen.getByRole("listitem", { current: "step" });
    expect(current.textContent).toMatch(/Approved, done/);
    expect(screen.getByText(/Paid/).textContent).toMatch(/not yet/);
  });

  it("shows the officer's question when it needs info, and the reason when it wasn't approved", () => {
    const { rerender } = render(<ReimbursementTracker r={{ ...base, status: "needs_info", rejection_reason: "Which event was this for?" }} />);
    expect(screen.getByText("Needs info: Which event was this for?")).toBeTruthy();
    rerender(<ReimbursementTracker r={{ ...base, status: "rejected", rejection_reason: "Not a chapter expense" }} />);
    expect(screen.getByText("Not approved: Not a chapter expense")).toBeTruthy();
    expect(screen.getByText(/Paid/).textContent).toMatch(/stopped/);
  });
});
