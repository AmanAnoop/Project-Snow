"use client";

import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { Card, CardHeader } from "@/components/ui";
import { LocalTime } from "@/components/ui/local-time";
import type { ActivityEntity, ActivityEvent } from "@/lib/activity";

interface Props {
  orgId: string;
  entityType: ActivityEntity;
  entityId: string;
  title?: string;
}

/** What happened to a record, newest first (lib/activity.ts). */
export function ActivityTimeline({ orgId, entityType, entityId, title = "Activity" }: Props) {
  const [events, setEvents] = useState<ActivityEvent[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({ org_id: orgId, entity_type: entityType, entity_id: entityId });
    fetch(`/api/activity?${params}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const body = (await r.json()) as { events: ActivityEvent[] };
        if (!cancelled) setEvents(body.events);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [orgId, entityType, entityId]);

  return (
    <Card>
      <CardHeader title={title} icon={<History size={16} />} />
      {failed ? (
        <p className="text-sm text-muted-foreground">Couldn&apos;t load the history right now.</p>
      ) : events === null ? (
        <div className="space-y-2" aria-busy="true" aria-label="Loading history">
          {[0, 1, 2].map((i) => <div key={i} className="h-8 rounded bg-surface-2 animate-pulse" />)}
        </div>
      ) : events.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing has happened here yet.</p>
      ) : (
        <ol className="m-0 list-none space-y-3 border-l border-border pl-4">
          {events.map((e) => (
            <li key={e.id} className="relative">
              <span aria-hidden className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-greek-600" />
              <p className="text-sm text-foreground">
                {e.actor_name ? <span className="font-medium">{e.actor_name} </span> : null}
                {e.summary}
              </p>
              <p className="text-xs text-muted-foreground">
                <LocalTime iso={e.created_at} />
              </p>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
