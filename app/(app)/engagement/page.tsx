"use client";

import { useState, useEffect, useCallback } from "react";
import { orgTerms } from "@/lib/terminology";
import { useOrg } from "@/hooks/use-org";
import { EmptyState, LoadView, PageHeader, PageSkeleton } from "@/components/ui";
import { EngagementDashboard, type EngagementMember, type EngagementEvent } from "@/components/engagement/engagement-dashboard";
import { isGreekOrg } from "@/lib/utils";

const BONDING_TYPES = ["brotherhood", "sisterhood"];
const SEMESTER_GOAL = 4;

/** Throws when it fails, so a failed read never counts as "nobody came". */
async function readJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`[engagement] ${res.status} from ${url.split("?")[0]}`);
  return (await res.json()) as T;
}

export default function EngagementPage() {
  const { orgId, orgType, loading } = useOrg();
  if (loading) return <PageSkeleton stats={0} rows={5} />;
  if (!orgId || !isGreekOrg(orgType)) {
    return (
      <div className="ds-page-stack">
        <PageHeader title="Engagement" />
        <EmptyState title="Not used by your group" description="Engagement tracking is for fraternities and sororities." />
      </div>
    );
  }
  return <ChapterEngagement key={orgId} orgId={orgId} orgType={orgType} />;
}

function ChapterEngagement({ orgId, orgType }: { orgId: string; orgType: string }) {
  const [members, setMembers] = useState<EngagementMember[]>([]);
  const [events, setEvents] = useState<EngagementEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const orgLabel = orgTerms(orgType).bond;

  const load = useCallback(async (oid: string, signal: AbortSignal) => {
    const semesterStart = new Date();
    semesterStart.setMonth(semesterStart.getMonth() - 4);

    const [allMembers, allEvents] = await Promise.all([
      readJson<Array<{ id: string; full_name: string; membership_status: string }>>(`/api/members?org_id=${encodeURIComponent(oid)}&scope=roster`, signal),
      readJson<Array<{ id: string; title: string; type: string; starts_at: string }>>(`/api/events?org_id=${encodeURIComponent(oid)}`, signal),
    ]);

    const memberList = allMembers
      .filter((m) => m.membership_status === "active" || m.membership_status === "new_member")
      .map((m) => ({ id: m.id, full_name: m.full_name }));
    const eventList = allEvents
      .filter((e) => BONDING_TYPES.includes(e.type) && new Date(e.starts_at) >= semesterStart)
      .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());
    const eventIds = eventList.map((e) => e.id);

    let rsvps: Array<{ member_id: string | null; event_id: string; checked_in: boolean }> = [];
    if (eventIds.length > 0) {
      const payload = await readJson<{ rsvps?: typeof rsvps }>(
        `/api/events/rsvps?org_id=${encodeURIComponent(oid)}&event_ids=${eventIds.join(",")}&checked_in=true`,
        signal,
      );
      rsvps = payload.rsvps ?? [];
    }

    const pastEvents = eventList.filter((e) => new Date(e.starts_at) < new Date());
    const totalPast = pastEvents.length;

    const engagementMembers: EngagementMember[] = memberList.map((m) => {
      const attended = rsvps.filter((r) => r.member_id === m.id).length;
      return {
        id: m.id,
        full_name: m.full_name,
        attended,
        total: totalPast,
        rate: totalPast > 0 ? Math.round((attended / totalPast) * 100) : 0,
      };
    });

    let counts: Record<string, { going: number }> = {};
    if (eventIds.length > 0) {
      const payload = await readJson<{ counts?: typeof counts }>(
        `/api/events/rsvps?org_id=${encodeURIComponent(oid)}&event_ids=${eventIds.join(",")}`,
        signal,
      );
      counts = payload.counts ?? {};
    }
    const engagementEvents: EngagementEvent[] = eventList.map((e) => ({
      id: e.id,
      title: e.title,
      type: e.type,
      starts_at: e.starts_at,
      attendeeCount: counts[e.id]?.going ?? 0,
    }));

    if (signal.aborted) return;
    setMembers(engagementMembers);
    setEvents(engagementEvents);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    load(orgId, controller.signal)
      .catch((err) => {
        if (controller.signal.aborted) return;
        console.error(err);
        setFailed(true);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [orgId, load, attempt]);

  return (
    <div className="ds-page-stack">
      <PageHeader
        title={`${orgLabel} Engagement`}
        description="Track bonding event participation and semester goals"
      />
      <LoadView loading={loading} error={failed} errorTitle="Engagement didn't load" onRetry={() => setAttempt((n) => n + 1)}>
        <EngagementDashboard
          members={members}
          events={events}
          semesterGoal={SEMESTER_GOAL}
          orgLabel={orgLabel}
          orgType={orgType}
        />
      </LoadView>
    </div>
  );
}
