import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }));
import { trendPoints } from "@/lib/dashboard-data";

describe("trendPoints", () => {
  it("turns database counts into chart points without a row limit", () => {
    const { engagementTrend, attendanceTrend } = trendPoints({
      engagement: [{ week_start: "2026-12-14", photos: 450, announcements: 3 }],
      attendance: [{ event_id: "e", title: "Chapter", starts_at: "2026-12-15T01:00:00Z", total: 148, checked_in: 111 }],
      events_total: 9,
    });
    expect(engagementTrend).toEqual([{ label: "Dec 14", photos: 450, announcements: 3 }]);
    expect(attendanceTrend[0]).toMatchObject({ rate: 75, checkedIn: 111, total: 148 });
  });

  it("handles no data", () => {
    expect(trendPoints(null)).toEqual({ engagementTrend: [], attendanceTrend: [] });
  });
});
