/**
 * Statuses worked out from dates when read, so they cannot go stale.
 * A stored status is only trusted for things dates cannot tell (draft,
 * cancelled, an officer closing a campaign early).
 */
import { eventEndsAt, type EventTimes } from "@/lib/event-time";
import { DEFAULT_TIME_ZONE, todayInZone } from "@/lib/datetime";

export type EventLifecycle = "draft" | "cancelled" | "upcoming" | "live" | "past";

export function eventStatus(
  event: EventTimes & { status?: string | null },
  now: Date = new Date(),
): EventLifecycle {
  if (event.status === "cancelled") return "cancelled";
  if (event.status === "draft") return "draft";
  const start = new Date(event.starts_at);
  if (now < start) return "upcoming";
  if (now < eventEndsAt(event)) return "live";
  return "past";
}

export const EVENT_STATUS_LABEL: Record<EventLifecycle, string> = {
  draft: "Draft",
  cancelled: "Cancelled",
  upcoming: "Upcoming",
  live: "Happening now",
  past: "Past",
};

export const EVENT_STATUS_COLOR: Record<EventLifecycle, "gray" | "red" | "blue" | "green" | "yellow"> = {
  draft: "yellow",
  cancelled: "red",
  upcoming: "blue",
  live: "green",
  past: "gray",
};

export type CampaignLifecycle = "scheduled" | "active" | "ended";

/**
 * A campaign is active between its start and end dates (inclusive, in the
 * chapter's zone). `is_active = false` means an officer closed it early.
 */
export function campaignStatus(
  campaign: { start_date?: string | null; end_date?: string | null; is_active?: boolean | null },
  timeZone: string = DEFAULT_TIME_ZONE,
  now: Date = new Date(),
): CampaignLifecycle {
  const today = todayInZone(timeZone, now);
  if (campaign.end_date && String(campaign.end_date).slice(0, 10) < today) return "ended";
  if (campaign.is_active === false) return "ended";
  if (campaign.start_date && String(campaign.start_date).slice(0, 10) > today) return "scheduled";
  return "active";
}
