"use client";

import { QrCode, Share2 } from "lucide-react";
import Link from "next/link";
import toast from "react-hot-toast";

export function EventHeroActions({ eventId, eventTitle }: { eventId: string; eventTitle: string }) {
  async function shareEvent() {
    const url = typeof window !== "undefined" ? window.location.href : "";
    const text = `You're invited: ${eventTitle}`;

    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ title: eventTitle, text, url });
        return;
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
      }
    }

    try {
      await navigator.clipboard.writeText(url);
      toast.success("Event link copied to clipboard");
    } catch {
      toast.error("Could not copy link — try copying from the address bar");
    }
  }

  return (
    <div className="flex gap-1">
      <Link
        href={`/events/${eventId}/checkin`}
        className="flex h-11 w-11 items-center justify-center rounded-control border-0 bg-transparent text-muted transition-colors duration-fast hover:bg-bg-subtle hover:text-foreground"
        title="Open check-in"
        aria-label="Open check-in"
      >
        <QrCode size={15} />
      </Link>
      <button
        type="button"
        onClick={shareEvent}
        className="flex h-11 w-11 items-center justify-center rounded-control border-0 bg-transparent text-muted transition-colors duration-fast hover:bg-bg-subtle hover:text-foreground"
        title="Share event"
        aria-label="Share event"
      >
        <Share2 size={15} />
      </button>
    </div>
  );
}
