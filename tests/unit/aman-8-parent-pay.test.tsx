// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ParentPayClient } from "@/components/payments/parent-pay-client";
import { parentAskLine, parentContactLine, parentLinkLine, parentPaidLine } from "@/components/payments/parent-pay-words";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function stubView(body: Record<string, unknown>, ok = true) {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok, json: async () => body })));
}

const unpaid = {
  paid: false, orgName: "Alpha Beta", memberName: "Sam", title: "Spring dues",
  checkoutAmount: 250, amount: 250, paidAmount: 0, dueDate: "2027-02-01", status: "pending", canPayByCard: true,
};

describe("parent payment words", () => {
  it("says who is asking, for whom and for what", () => {
    expect(parentAskLine({ orgName: "Alpha Beta", memberName: "Sam", title: "Spring dues" })).toBe("Alpha Beta is asking you to pay Sam's Spring dues.");
  });

  it("still reads as a sentence when names are missing", () => {
    expect(parentAskLine({})).toBe("Your student's chapter is asking you to pay chapter dues.");
    expect(parentPaidLine({})).toBe("This payment to your student's chapter is complete. Thank you.");
    expect(parentLinkLine({})).toBe("Your student or the chapter treasurer sent you this link. It shows this one charge and nothing else.");
  });

  it("treats the server's stand-in names as missing", () => {
    const who = { orgName: "Chapter", memberName: "Sam", title: "Chapter payment" };
    expect(parentAskLine(who)).toBe("Your student's chapter is asking you to pay Sam's chapter dues.");
    expect(parentPaidLine(who)).toBe("Sam's payment to your student's chapter is complete. Thank you.");
  });

  it("points to the chapter email when there is one, and to people when not", () => {
    expect(parentContactLine({ memberName: "Sam", contactEmail: "treasurer@ab.org" })).toBe("Questions about this charge? Email the chapter at treasurer@ab.org, or ask Sam.");
    expect(parentContactLine({ memberName: "Sam", contactEmail: "  " })).toBe("Questions about this charge? Ask Sam or the chapter treasurer.");
  });
});

describe("parent payment page", () => {
  it("explains the request before the pay button", async () => {
    stubView(unpaid);
    render(<ParentPayClient token="t" />);
    const heading = await screen.findByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("Alpha Beta is asking you to pay Sam's Spring dues.");
    expect(screen.getAllByRole("definition").map((d) => d.textContent)).toEqual(["Alpha Beta", "Spring dues", "Sam"]);
    expect(screen.getAllByRole("term").map((d) => d.textContent)).toEqual(["Who is asking", "What it's for", "For member"]);
    expect(screen.getByText("Questions about this charge? Ask Sam or the chapter treasurer.")).toBeTruthy();
    const pay = screen.getByRole("button", { name: /Pay \$250/ });
    expect(heading.compareDocumentPosition(pay) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows the chapter's contact email when the server sends it", async () => {
    stubView({ ...unpaid, contactEmail: "treasurer@ab.org" });
    render(<ParentPayClient token="t" />);
    const link = await screen.findByRole("link", { name: "treasurer@ab.org" });
    expect(link.getAttribute("href")).toBe("mailto:treasurer@ab.org");
    expect(link.parentElement?.textContent).toBe("Questions about this charge? Email the chapter at treasurer@ab.org, or ask Sam.");
  });

  it("shows no pay button and still explains when card payments are off", async () => {
    stubView({ ...unpaid, canPayByCard: false });
    render(<ParentPayClient token="t" />);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("button", { name: /Pay/ })).toBeNull();
    expect(screen.getByText(/Card payments are off/)).toBeTruthy();
    expect(screen.getByText(/Questions about this charge\?/)).toBeTruthy();
  });

  it("shows no pay button while a bank payment is processing", async () => {
    stubView({ ...unpaid, processing: true });
    render(<ParentPayClient token="t" />);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("button", { name: /Pay/ })).toBeNull();
    expect(screen.getByText(/A bank payment is processing/)).toBeTruthy();
    expect(screen.getByText(/Questions about this charge\?/)).toBeTruthy();
  });

  it("tells a parent who to ask on the paid screen", async () => {
    stubView({ paid: true, orgName: "Alpha Beta", memberName: "Sam", receipt: null });
    render(<ParentPayClient token="t" />);
    expect(await screen.findByText("Already paid")).toBeTruthy();
    expect(screen.getByText("Sam's payment to Alpha Beta is complete. Thank you.")).toBeTruthy();
    expect(screen.getByText("Questions about this charge? Ask Sam or the chapter treasurer.")).toBeTruthy();
  });
});
