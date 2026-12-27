// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const ORG = "11111111-1111-4111-8111-111111111111";
vi.mock("@/hooks/use-org", () => ({ useOrg: () => ({ orgId: ORG, role: "general_member", orgTimeZone: "America/Chicago" }) }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: toast }));

import { HousingClient } from "@/components/housing/housing-client";
import { ConfirmProvider } from "@/components/ui";

let answer: Record<string, unknown>;
let toastsWhenAnswered = -1;
let sent: Record<string, unknown> | null;
beforeEach(() => {
  sent = null;
  toastsWhenAnswered = -1;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/housing?")) return Response.json({ today: "2027-03-16", rooms: [], assignments: [], maintenance: [], contacts: [], myMemberId: null });
    if (url === "/api/housing/maintenance/photo") return Response.json({ photoPath: "chapter/maintenance/photo.jpg" }, { status: 201 });
    if (url === "/api/housing/maintenance") {
      sent = JSON.parse(String(init?.body));
      toastsWhenAnswered = toast.success.mock.calls.length;
      return Response.json(answer, { status: 201 });
    }
    return Response.json([]);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); toast.success.mockReset(); toast.error.mockReset(); });

async function sendRequest(withPhoto: boolean) {
  render(<ConfirmProvider><HousingClient /></ConfirmProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Submit maintenance request" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getAllByRole("textbox")[0], { target: { value: "Leak under the sink" } });
  if (withPhoto) fireEvent.change(within(dialog).getByLabelText("Photo (optional)"), { target: { files: [new File(["x"], "leak.jpg", { type: "image/jpeg" })] } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
  await waitFor(() => expect(sent).not.toBeNull());
}

describe("sending a repair photo", () => {
  it("says the photo went only after the server attached it", async () => {
    answer = { id: "r1", photoAttached: true };
    await sendRequest(true);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Maintenance request sent with the photo"));
    expect(toastsWhenAnswered).toBe(0);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([["the server couldn't attach it", { id: "r1", photoAttached: false }], ["the server didn't say", { id: "r1" }]])("shows no success when %s", async (_why, reply) => {
    answer = reply;
    await sendRequest(true);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("the photo didn't attach")));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("a request without a photo is confirmed as before", async () => {
    answer = { id: "r1" };
    await sendRequest(false);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Maintenance request submitted"));
  });
});
