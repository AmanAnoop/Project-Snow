"use client";

import { useState, useEffect } from "react";
import { Check } from "lucide-react";
import toast from "react-hot-toast";
import { Skeleton } from "@/components/ui";
import { cn } from "@/lib/utils";

export default function EventRsvpButton({
  eventId,
  orgId,
}: {
  eventId: string;
  orgId: string;
}) {
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [place, setPlace] = useState<number | null>(null);

  useEffect(() => {
    async function loadRsvp() {
      const res = await fetch(
        `/api/events/rsvp?event_id=${encodeURIComponent(eventId)}&org_id=${encodeURIComponent(orgId)}`,
      );
      if (res.ok) {
        const data = await res.json();
        setStatus(data.status ?? null);
        setPlace(typeof data.place === "number" ? data.place : null);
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
      body: JSON.stringify({ eventId, status: newStatus }),
    });
    setSaving(false);
    if (!res.ok) {
      toast.error((await res.json().catch(() => ({}))).error ?? "RSVP failed");
      return;
    }
    const data = await res.json();
    setStatus(data.status);
    if (data.waitlisted) {
      setPlace(typeof data.place === "number" ? data.place : null);
      toast.success(typeof data.place === "number" ? `The event is full. You're number ${data.place} on the waitlist.` : "The event is full. You're on the waitlist.");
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
      <div className="space-y-1.5">
        <p className="m-0 flex min-h-11 items-center justify-center rounded-control bg-bg-subtle text-sm font-medium text-foreground">
          {place ? `You're number ${place} on the waitlist` : "You are on the waitlist"}
        </p>
        <p className="m-0 text-center text-xs text-muted">We&apos;ll let you know here if a spot opens up.</p>
        <button
          type="button"
          disabled={saving}
          onClick={() => rsvp("not_going")}
          className="flex min-h-10 w-full items-center justify-center rounded-control border-0 bg-transparent text-sm font-medium text-muted hover:text-foreground disabled:opacity-60"
        >
          Leave the waitlist
        </button>
      </div>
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
