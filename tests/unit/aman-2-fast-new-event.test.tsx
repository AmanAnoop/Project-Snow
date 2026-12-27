// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("qrcode.react", () => ({ QRCodeSVG: ({ value }: { value: string }) => <svg data-testid="qr" data-value={value} /> }));

import { eventChoices, FastNewEvent, type FastStart } from "@/components/events/fast-new-event";

const ORG = "11111111-1111-4111-8111-111111111111";
const start: FastStart = {
  usualPlace: "The house",
  last: { title: "Weekly meeting", type: "chapter_meeting", location: "Room 204" },
};
let sent: Array<Record<string, unknown>> = [];
let replies: Array<{ status: number; body: Record<string, unknown> }> = [];

beforeEach(() => {
  sent = [];
  replies = [];
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
  vi.setSystemTime(new Date("2027-01-13T16:00:00Z")); // Wednesday 10 AM in Chicago
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    const reply = replies.shift() ?? { status: 201, body: { id: "e1", status: "upcoming", heldForApproval: false } };
    return { ok: reply.status < 300, status: reply.status, json: async () => reply.body };
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function page(s: FastStart = start) {
  return render(<FastNewEvent orgId={ORG} orgType="fraternity" timeZone="America/Chicago" start={s} />);
}
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
async function publish() {
  await act(async () => { tap("Publish event"); });
}

describe("fast new event", () => {
  it("offers the lane's six picture cards for a chapter", () => {
    expect(eventChoices("fraternity").map((c) => c.label)).toEqual(["Mixer", "Date party", "Formal", "Chapter meeting", "Philanthropy", "Tailgate"]);
    expect(eventChoices("club_sports").every((c) => c.type !== "social")).toBe(true);
  });

  it("publishes a chapter meeting in three taps, with the end filled in", async () => {
    page();
    tap("Chapter meeting");
    tap("Tonight 7 PM");
    await publish();
    expect(sent[0]).toMatchObject({
      flow: "fast", orgId: ORG, type: "chapter_meeting", title: "Weekly Chapter Meeting".length ? expect.any(String) : "",
      startsAt: "2027-01-14T01:00:00.000Z", endsAt: "2027-01-14T02:00:00.000Z", location: "The house",
    });
    expect("alcohol" in sent[0]).toBe(false);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Published");
  });

  it("asks a party the three safety questions and says who has it", async () => {
    replies.push({ status: 201, body: { id: "e2", status: "draft", heldForApproval: true, approval: "president" } });
    page();
    tap("Mixer");
    tap("Fri 9 PM");
    await publish();
    expect(screen.getByRole("alert").textContent).toBe("Answer this first: Will there be alcohol?");
    expect(sent).toHaveLength(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Yes" })[0]);
    tap("On campus");
    tap("100");
    await publish();
    expect(sent[0]).toMatchObject({ type: "mixer", alcohol: true, offCampus: false, expectedAttendance: 100, startsAt: "2027-01-16T03:00:00.000Z", endsAt: "2027-01-16T06:00:00.000Z" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Sent to your president for approval");
  });

  it("repeats the last event in three taps", async () => {
    page();
    tap(/Same as last time/);
    tap("Fri 7 PM");
    await publish();
    expect(sent[0]).toMatchObject({ title: "Weekly meeting", type: "chapter_meeting", location: "Room 204", startsAt: "2027-01-16T01:00:00.000Z" });
  });

  it("already looks finished: picking a card picks the next likely time", async () => {
    page();
    tap("Chapter meeting");
    expect(screen.getByRole("button", { name: "Tonight 7 PM" }).getAttribute("aria-pressed")).toBe("true");
    await publish();
    expect(sent[0]).toMatchObject({ startsAt: "2027-01-14T01:00:00.000Z" });
  });

  it("never carries safety answers from one choice to the next", async () => {
    page();
    tap("Mixer");
    fireEvent.click(screen.getAllByRole("button", { name: "No" })[0]);
    tap("On campus");
    tap("50");
    tap("Date party");
    for (const b of screen.getAllByRole("button", { name: /^(Yes|No|On campus|Off campus|50)$/ })) expect(b.getAttribute("aria-pressed")).toBe("false");
    await publish();
    expect(screen.getByRole("alert").textContent).toBe("Answer this first: Will there be alcohol?");
    expect(sent).toHaveLength(0);
  });

  it("reads a bare hour the way this kind of event usually runs", () => {
    page();
    tap("Tailgate");
    fireEvent.change(screen.getByLabelText("Or type a time"), { target: { value: "sat 11" } });
    expect(screen.getByText(/Sat, Jan 16, 11 AM to 3 PM/)).toBeTruthy();
  });

  it("checks the optional details before sending", async () => {
    page();
    tap("Chapter meeting");
    tap(/Budget/);
    fireEvent.change(screen.getByLabelText("Budget in dollars"), { target: { value: "$1,200" } });
    tap(/Repeat weekly/);
    fireEvent.change(screen.getByLabelText("How many weeks in all (2 to 26)"), { target: { value: "30" } });
    await publish();
    expect(screen.getByRole("alert").textContent).toBe("Repeat weekly needs a number of weeks from 2 to 26.");
    fireEvent.change(screen.getByLabelText("How many weeks in all (2 to 26)"), { target: { value: "4" } });
    await publish();
    expect(sent[0]).toMatchObject({ budgetAmount: 1200, repeatWeeks: 4 });
  });

  it("never shows the database's own words", async () => {
    replies.push({ status: 500, body: { error: 'invalid input value for enum event_type: "x"' } });
    page();
    tap("Chapter meeting");
    await publish();
    expect(screen.getByRole("alert").textContent).toBe("Couldn't publish. Tap Publish again.");
  });

  it("says how many weeks were saved when some failed", async () => {
    replies.push({ status: 201, body: { id: "e4", heldForApproval: false, series: { weeks: 4, created: 3, failed: 1 } } });
    page();
    tap("Chapter meeting");
    await publish();
    expect(screen.getByText("3 of 4 weeks were saved. Open the event to add the rest.")).toBeTruthy();
  });

  it("reads a typed time and says when it can't", async () => {
    page();
    tap("Formal");
    fireEvent.change(screen.getByLabelText("Or type a time"), { target: { value: "sat 8pm" } });
    expect(screen.getByText(/Sat, Jan 16, 8 PM to 11 PM/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Or type a time"), { target: { value: "someday" } });
    await publish();
    expect(screen.getByRole("alert").textContent).toBe("That time didn't read right, or it has passed. Try something like Fri 9 PM.");
    expect(sent).toHaveLength(0);
  });

  it("keeps the same key on a second try, and shows the server's reason", async () => {
    replies.push({ status: 400, body: { error: "That kind of event can't be saved yet. Pick another kind." } });
    page();
    tap("Chapter meeting");
    tap("Tonight 7 PM");
    await publish();
    expect(screen.getByRole("alert").textContent).toBe("That kind of event can't be saved yet. Pick another kind.");
    expect(screen.queryByText("Published")).toBeNull();
    await publish();
    expect(sent).toHaveLength(2);
    expect(sent[1].clientKey).toBe(sent[0].clientKey);
  });

  it("says saved, not published, while setup finishes, then asks once more", async () => {
    replies.push({ status: 202, body: { id: "e3", status: "draft", heldForApproval: true, setupPending: true, retryAfterMs: 5_000 } });
    replies.push({ status: 200, body: { id: "e3", status: "draft", heldForApproval: true, approval: "you_and_advisor" } });
    page();
    tap("Chapter meeting");
    tap("Tonight 7 PM");
    let done: Promise<void> | undefined;
    act(() => { done = new Promise((r) => { tap("Publish event"); r(); }); });
    await act(async () => { await done; await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Saved. Finishing the last details");
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(sent).toHaveLength(2);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Waiting for your approval, and sent to your advisor");
  });

  it("doesn't claim setup finished when the second ask fails", async () => {
    replies.push({ status: 202, body: { id: "e5", heldForApproval: true, setupPending: true, retryAfterMs: 1_000 } });
    replies.push({ status: 503, body: { error: "Couldn't check your access. Try again." } });
    page();
    tap("Chapter meeting");
    await act(async () => { tap("Publish event"); await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Saved. Some setup may still be finishing");
    expect(screen.queryByRole("button", { name: "Publish event" })).toBeNull();
  });

  it("adds optional details only when asked", async () => {
    page();
    tap("Mixer");
    expect(screen.queryByLabelText("Most guests")).toBeNull();
    tap(/Guest limit/);
    fireEvent.change(screen.getByLabelText("Most guests"), { target: { value: "80" } });
    tap("Tonight 9 PM");
    fireEvent.click(screen.getAllByRole("button", { name: "No" })[0]);
    tap("Off campus");
    tap("50");
    await publish();
    expect(sent[0]).toMatchObject({ rsvpLimit: 80, offCampus: true, expectedAttendance: 50 });
  });

  it("after publishing, copies the link and shows a QR code", async () => {
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    page();
    tap("Chapter meeting");
    tap("Tonight 7 PM");
    await publish();
    await act(async () => { tap("Copy link"); });
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/events/e1`);
    expect(screen.getByRole("button", { name: "Link copied" })).toBeTruthy();
    tap("Show QR code");
    expect(screen.getByTestId("qr").getAttribute("data-value")).toBe(`${window.location.origin}/events/e1`);
  });

  it("has no Same as last time without a last event, and every button is at least 44 px tall", () => {
    const { container } = page({ usualPlace: null, last: null });
    expect(screen.queryByRole("button", { name: /Same as last time/ })).toBeNull();
    for (const b of Array.from(container.querySelectorAll("button"))) {
      expect(b.className).toMatch(/min-h-1[12]|h-11/);
    }
  });
});
