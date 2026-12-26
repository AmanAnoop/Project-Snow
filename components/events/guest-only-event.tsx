import { GuestReplyForm } from "@/components/events/guest-reply-form";

interface Head { title: string; orgName: string; startsAt: string }

/**
 * An invite-only event that takes replies by link: only what a guest may see
 * (no place, no address) and the reply form. The page decides on the server
 * whether to show it at all.
 */
export function GuestOnlyEvent({ eventId, head, timeZone }: { eventId: string; head: Head; timeZone: string }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col gap-4 px-4 py-8">
      {(
        <>
          <header className="flex flex-col gap-1">
            <p className="m-0 text-xs text-muted">{head.orgName} invited you</p>
            <h1 className="m-0 text-xl font-semibold tracking-tight text-foreground">{head.title}</h1>
            <p className="m-0 text-sm text-muted">
              {new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(head.startsAt)).replace(":00", "")}
            </p>
          </header>
          <GuestReplyForm eventId={eventId} timeZone={timeZone} />
        </>
      )}
    </main>
  );
}
