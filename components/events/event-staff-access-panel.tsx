"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { UserCheck } from "lucide-react";
import { Badge, Button, Card, CardHeader, Select } from "@/components/ui";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { mutate } from "@/lib/client/mutate";

type Permission = "scan_tickets" | "manage_guest_lists" | "manage_incidents";

interface Person {
  userId: string;
  name: string;
  soberMonitor: boolean;
  driver: boolean;
}

interface Grant {
  userId: string;
  permission: Permission;
  expiresAt: string;
}

const KIND_LABELS: Record<Permission, string> = {
  scan_tickets: "Door check-in",
  manage_guest_lists: "Guest list",
  manage_incidents: "Incident reports",
};

const KIND_OPTIONS = (Object.keys(KIND_LABELS) as Permission[]).map((value) => ({ value, label: KIND_LABELS[value] }));

/**
 * Lets the President or owner give someone access for this one event: the
 * door, the guest list or incident reports. It ends six hours after the event.
 */
export function EventStaffAccessPanel({ eventId }: { eventId: string }) {
  const [people, setPeople] = useState<Person[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [personId, setPersonId] = useState("");
  const [kind, setKind] = useState<Permission>("scan_tickets");
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/events/${eventId}/access`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoadError(typeof body.error === "string" ? body.error : "Couldn't load who is helping at this event.");
        return;
      }
      setLoadError(null);
      setPeople(body.people ?? []);
      setGrants(body.grants ?? []);
    } catch {
      setLoadError("Couldn't reach the server. Check your connection and try again.");
    }
  }, [eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  const nameOf = useCallback((userId: string) => people.find((p) => p.userId === userId)?.name ?? "Member", [people]);
  const suggested = useMemo(
    () => people.filter((p) => (p.soberMonitor || p.driver) && !grants.some((g) => g.userId === p.userId && g.permission === "scan_tickets")),
    [people, grants],
  );

  async function setAccess(userId: string, permission: Permission, granted: boolean) {
    const key = `${userId}:${permission}`;
    setSaving(key);
    const result = await mutate(
      `/api/events/${eventId}/access`,
      { method: "POST", body: { userId, permission, granted } },
      {
        success: granted
          ? `${nameOf(userId)} can help with ${KIND_LABELS[permission].toLowerCase()} at this event.`
          : `${nameOf(userId)} no longer helps with ${KIND_LABELS[permission].toLowerCase()}.`,
        failure: "Couldn't change their access. Try again.",
      },
    );
    setSaving(null);
    if (result.ok) {
      if (granted) setPersonId("");
      await load();
    }
  }

  return (
    <Card>
      <CardHeader
        title="Event helpers"
        icon={<UserCheck size={16} />}
        description="Give someone access for this event only. It ends six hours after the event."
      />
      {loadError ? (
        <p className="m-0 text-sm text-muted" role="alert">{loadError}</p>
      ) : (
        <div className="flex flex-col gap-4">
          {grants.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {grants.map((g) => (
                <li key={`${g.userId}:${g.permission}`} className="flex min-h-11 items-center justify-between gap-3 border-b border-border">
                  <span className="min-w-0 truncate text-sm text-foreground">
                    {nameOf(g.userId)} <span className="text-muted">· {KIND_LABELS[g.permission]}</span>
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={saving === `${g.userId}:${g.permission}`}
                    onClick={() => setAccess(g.userId, g.permission, false)}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}

          {suggested.length > 0 && (
            <div className="flex flex-col gap-2">
              <p className="m-0 text-xs font-medium text-muted">Sober monitors and drivers</p>
              {suggested.map((p) => (
                <div key={p.userId} className="flex min-h-11 items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-2 text-sm text-foreground">
                    <span className="truncate">{p.name}</span>
                    {p.soberMonitor && <Badge label="Sober monitor" color="gray" />}
                    {p.driver && <Badge label="Driver" color="gray" />}
                  </span>
                  <Button size="sm" variant="secondary" loading={saving === `${p.userId}:scan_tickets`} onClick={() => setAccess(p.userId, "scan_tickets", true)}>
                    Give door access
                  </Button>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-col gap-3">
            <SearchableCombobox
              label="Person"
              value={personId}
              options={people.map((p) => ({ value: p.userId, label: p.name }))}
              onChange={setPersonId}
              placeholder="Search members"
            />
            <Select label="Helps with" value={kind} options={KIND_OPTIONS} onChange={(e) => setKind(e.target.value as Permission)} />
            <Button
              size="sm"
              disabled={!personId}
              loading={saving === `${personId}:${kind}`}
              onClick={() => personId && setAccess(personId, kind, true)}
            >
              Give access
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
