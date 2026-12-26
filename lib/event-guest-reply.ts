import type { SupabaseClient } from "@supabase/supabase-js";

export type GuestReplyStatus = "going" | "maybe" | "declined";

/** What a guest's page shows. Never the chapter's id; the address only once let in. */
export interface GuestView {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string | null;
  orgName: string;
  open: boolean;
  /** Invite-only: the place and address show only once a guest is let in. */
  inviteOnly: boolean;
  location: string | null;
  address: string | null;
  reply: { name: string; status: GuestReplyStatus; letIn: boolean } | null;
}

/** Reads the guest view through the server-only function (migration 271). Null when the event takes no link replies. */
export async function loadGuestView(
  service: SupabaseClient,
  eventId: string,
  replyKey: string | null,
): Promise<{ orgId: string; public: GuestView } | null> {
  const { data, error } = await service.rpc("guest_reply_view", { p_event_id: eventId, p_reply_key: replyKey });
  if (error) {
    // The function isn't there until migration 271 is applied: no link replies yet.
    if (error.code === "PGRST202" || error.code === "42883") return null;
    throw error;
  }
  if (!data) return null;
  const v = data as Record<string, unknown>;
  const reply = v.reply as { name: string; status: GuestReplyStatus; let_in: boolean } | null;
  return {
    orgId: String(v.org_id),
    public: {
      id: String(v.id),
      title: String(v.title ?? ""),
      startsAt: String(v.starts_at),
      endsAt: v.ends_at ? String(v.ends_at) : null,
      orgName: String(v.org_name ?? ""),
      open: v.open === true,
      inviteOnly: v.invite_only === true,
      location: (v.location as string | null) ?? null,
      address: (v.address as string | null) ?? null,
      reply: reply ? { name: reply.name, status: reply.status, letIn: reply.let_in === true } : null,
    },
  };
}

export const GUEST_STATUS_WORDS: Record<GuestReplyStatus, string> = {
  going: "Going",
  maybe: "Maybe",
  declined: "Can't go",
};

/**
 * Whether a public event page shows the guest reply form, decided on the
 * server: the event takes link replies and the chapter has `fast_events`.
 */
export async function guestRepliesShown(
  service: SupabaseClient,
  eventId: string,
  isOn: (orgId: string) => Promise<boolean>,
): Promise<GuestView | null> {
  const view = await loadGuestView(service, eventId, null);
  if (!view || !(await isOn(view.orgId))) return null;
  return view.public;
}
