// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { ChapterTools } from "@/components/dashboard/chapter-tools";
import { chapterTools } from "@/lib/dashboard-tools";
import { isRouteAllowed } from "@/lib/org-product";

const can = (...perms: string[]) => (p: string) => perms.includes(p);
const ids = (tools: ReturnType<typeof chapterTools>) => tools.map((t) => t.id);

describe("chapter tools on Home", () => {
  it("puts every finished feature from the issue one link from Home for a president", () => {
    const tools = chapterTools({ role: "president", can: can("edit_roster", "manage_events", "manage_payments", "view_payments"), lastEventId: "e1" });
    expect(ids(tools)).toEqual(["join-qr", "import", "seats", "repeat", "survey", "handoff", "receipts"]);
    expect(Object.fromEntries(tools.map((t) => [t.id, t.href]))).toEqual({
      "join-qr": "/roster/join-night",
      import: "/roster?import=1",
      seats: "/admin/seats",
      repeat: "/events/new?full=1",
      survey: "/events/e1",
      handoff: "/payments/handoff",
      receipts: "/payments",
    });
  });

  it("only offers what the person's own page checks would let them use", () => {
    expect(ids(chapterTools({ role: "treasurer", can: can("manage_payments", "view_payments"), lastEventId: "e1" }))).toEqual(["handoff", "receipts"]);
    expect(ids(chapterTools({ role: "vice_president", can: can("edit_roster"), lastEventId: null }))).not.toContain("seats");
    expect(chapterTools({ role: "general_member", can: () => false, lastEventId: "e1" })).toEqual([]);
  });

  it("leaves out the survey link until an event has happened", () => {
    expect(ids(chapterTools({ role: "social_chair", can: can("manage_events"), lastEventId: null }))).toEqual(["repeat"]);
  });

  it("links only to pages a fraternity has", () => {
    for (const tool of chapterTools({ role: "owner", can: () => true, lastEventId: "e1" })) {
      expect(isRouteAllowed("fraternity", tool.href.split("?")[0]), tool.href).toBe(true);
    }
  });

  it("shows each tool as a link with what you do there", () => {
    render(createElement(ChapterTools, { tools: chapterTools({ role: "president", can: can("edit_roster"), lastEventId: null }) }));
    expect(screen.getByRole("heading", { name: "Chapter tools" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Join QR code/ }).getAttribute("href")).toBe("/roster/join-night");
    expect(screen.getByText("Add a roster from a spreadsheet, or undo the last one")).toBeTruthy();
  });
});
