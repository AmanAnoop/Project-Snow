"use client";

import { useState, useEffect } from "react";
import { Check } from "lucide-react";
import toast from "react-hot-toast";
import { Skeleton } from "@/components/ui";
import { cn } from "@/lib/utils";

export default function EventRsvpButton({
  eventId,
  orgId,
  capacity,
  goingCount,
}: {
  eventId: string;
  orgId: string;
  capacity: number | null;
  goingCount: number;
}) {
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    async function loadRsvp() {
      const res = await fetch(
        `/api/events/rsvp?event_id=${encodeURIComponent(eventId)}&org_id=${encodeURIComponent(orgId)}`,
      );
      if (res.ok) {
        const data = await res.json();
        setStatus(data.status ?? null);
      }
      setLoading(false);
    }
    loadRsvp();
  }, [eventId, orgId]);

  async function rsvp(newStatus: string) {
    setSaving(true);
    const res = await fetch("/api/events/rsvp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        eventId,
        orgId,
        status: newStatus,
        capacity,
        goingCount,
      }),
    });
    setSaving(false);
    if (!res.ok) {
      toast.error((await res.json().catch(() => ({}))).error ?? "RSVP failed");
      return;
    }
    const data = await res.json();
    setStatus(data.status);
    if (data.waitlisted) {
      toast.success("Added to waitlist");
      return;
    }
    const label = data.status === "going"
      ? "You're going"
      : data.status === "not_going"
        ? "Marked as can't go"
        : "Marked as maybe";
    toast.success(label);
  }

  if (loading) return <Skeleton className="h-11" />;

  if (status === "waitlist") {
    return (
      <p className="m-0 flex min-h-11 items-center justify-center rounded-control bg-bg-subtle text-sm font-medium text-foreground">
        You are on the waitlist
      </p>
    );
  }

  const options = [
    { id: "going", label: "Going" },
    { id: "maybe", label: "Maybe" },
    { id: "not_going", label: "Can't go" },
  ] as const;

  return (
    <div>
      <div role="group" aria-label="RSVP" className="grid grid-cols-3 gap-1 rounded-control bg-bg-subtle p-1">
        {options.map((o) => {
          const on = status === o.id;
          return (
            <button
              key={o.id}
              type="button"
              aria-pressed={on}
              disabled={saving}
              onClick={() => !on && rsvp(o.id)}
              className={cn(
                "flex min-h-10 items-center justify-center gap-1.5 rounded-sm border-0 text-sm font-medium transition-[background-color,color,transform] duration-fast active:scale-[0.97] disabled:opacity-60",
                on
                  ? o.id === "going"
                    ? "bg-primary text-[var(--color-text-on-brand)]"
                    : "bg-bg-raised text-foreground shadow-sm"
                  : "bg-transparent text-muted hover:text-foreground",
              )}
            >
              {on && o.id === "going" && <Check size={14} aria-hidden />}
              {o.label}
            </button>
          );
        })}
      </div>
      {!status && <p className="m-0 mt-1.5 text-center text-xs text-muted">Let the chapter know if you are coming.</p>}
    </div>
  );
}
