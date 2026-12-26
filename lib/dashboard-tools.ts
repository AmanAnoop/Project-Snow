import type { Permission } from "@/lib/permissions";

/**
 * Finished features that were hard to find. Each link opens the page where the
 * feature is, so it is two taps from Home: this link, then the feature.
 */
export interface ChapterTool {
  id: string;
  label: string;
  /** What you do there, in a few words. */
  detail: string;
  href: string;
}

interface Who {
  role: string;
  can: (permission: Permission) => boolean;
  /** The last event that has happened, for its survey. */
  lastEventId: string | null;
}

/** Only tools whose page this person can use: the same checks those pages make. */
export function chapterTools({ role, can, lastEventId }: Who): ChapterTool[] {
  const tools: ChapterTool[] = [];
  if (can("edit_roster")) {
    tools.push({ id: "join-qr", label: "Join QR code", detail: "Show it so new members join on their phones", href: "/roster/join-night" });
    // ?import=1 puts the import and undo buttons on the roster page itself.
    tools.push({ id: "import", label: "Import members", detail: "Add a roster from a spreadsheet, or undo the last one", href: "/roster?import=1" });
  }
  // The seats page is for the president and owners, the same as the page's own check.
  if (role === "owner" || role === "president") {
    tools.push({ id: "seats", label: "Seats, handoffs and officer invites", detail: "Hand a seat to the next officer or invite one", href: "/admin/seats" });
  }
  if (can("manage_events")) {
    tools.push({ id: "repeat", label: "Repeating event", detail: "Set up a meeting that happens every week", href: "/events/new?full=1" });
    if (lastEventId) tools.push({ id: "survey", label: "Last event's survey", detail: "See how the last event went", href: `/events/${lastEventId}` });
  }
  if (can("manage_payments")) {
    tools.push({ id: "handoff", label: "Treasurer handoff", detail: "Pass the books to the next treasurer", href: "/payments/handoff" });
  }
  if (can("view_payments") || can("manage_payments")) {
    tools.push({ id: "receipts", label: "Payment receipts", detail: "Tap a member to open their charge and its receipt", href: "/payments" });
  }
  return tools;
}
