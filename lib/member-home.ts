import type { SupabaseClient } from "@supabase/supabase-js";
import { isPastDateKey } from "@/lib/datetime";

export interface BalanceRow {
  member_id?: string | null;
  amount: number | string;
  paid_amount: number | string | null;
  status?: string | null;
  due_date?: string | null;
}

export interface MemberBalance {
  owed: number;
  overdue: boolean;
  /** Earliest due date among unpaid charges, if any has one. */
  nextDue: string | null;
}

/** What one member still owes across all their charges. */
export function memberBalance(payments: BalanceRow[], memberId: string | null | undefined, timeZone: string, now = new Date()): MemberBalance {
  let owed = 0;
  let overdue = false;
  let nextDue: string | null = null;
  if (!memberId) return { owed, overdue, nextDue };
  for (const p of payments) {
    if (p.member_id !== memberId) continue;
    const left = Math.max(0, Number(p.amount) - Number(p.paid_amount ?? 0));
    if (left <= 0) continue;
    owed += left;
    if (p.status === "overdue" || isPastDateKey(p.due_date, timeZone, now)) overdue = true;
    if (p.due_date && (!nextDue || new Date(p.due_date) < new Date(nextDue))) nextDue = p.due_date;
  }
  return { owed: Math.round(owed * 100) / 100, overdue, nextDue };
}

export interface NextEventDetail {
  id: string;
  title: string;
  starts_at: string;
  location: string | null;
  cover: string | null;
  going: Array<{ name: string; src?: string | null }>;
  goingCount: number;
  myStatus: string | null;
}

/** The next event with who is going. Returns null if it cannot be read. */
export async function loadNextEvent(
  supabase: SupabaseClient,
  eventId: string | undefined,
  memberId: string | null | undefined,
): Promise<NextEventDetail | null> {
  if (!eventId) return null;
  const [eventRes, rsvpRes] = await Promise.all([
    supabase.from("events").select("id, title, starts_at, location, cover_image_url").eq("id", eventId).maybeSingle(),
    supabase
      .from("event_rsvps")
      .select("member_id, status, guest_name, member_profiles(full_name, profile_photo_url)")
      .eq("event_id", eventId)
      .limit(200),
  ]);
  const e = eventRes.data as { id: string; title: string; starts_at: string; location: string | null; cover_image_url: string | null } | null;
  if (!e) return null;
  type Row = {
    member_id: string | null;
    status: string | null;
    guest_name: string | null;
    member_profiles: { full_name: string; profile_photo_url: string | null } | { full_name: string; profile_photo_url: string | null }[] | null;
  };
  const rows = (rsvpRes.data ?? []) as unknown as Row[];
  const goingRows = rows.filter((r) => r.status === "going");
  const going = goingRows.flatMap((r) => {
    const mp = Array.isArray(r.member_profiles) ? r.member_profiles[0] : r.member_profiles;
    const name = mp?.full_name || r.guest_name;
    return name ? [{ name, src: mp?.profile_photo_url ?? null }] : [];
  });
  const mine = memberId ? rows.find((r) => r.member_id === memberId) : undefined;
  return {
    id: e.id,
    title: e.title,
    starts_at: e.starts_at,
    location: e.location,
    cover: e.cover_image_url,
    going,
    goingCount: goingRows.length,
    myStatus: mine?.status ?? null,
  };
}

export const VIEW_AS_MEMBER_COOKIE = "touse_view_as_member";
