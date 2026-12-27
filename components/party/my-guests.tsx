"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { Badge, Button, ErrorState, Input, QuickSheet, Section, undoToast } from "@/components/ui";
import { GuestSettings, type PartySettings } from "@/components/party/guest-settings";
import { mutate } from "@/lib/client/mutate";

interface Guest { id: string; name: string; status: string }
interface Data { guests: Guest[]; settings: PartySettings; keepsList: boolean }
const STATUS: Record<string, { label: string; color: "gray" | "green" | "yellow" }> = {
  invited: { label: "Invited", color: "gray" }, inside: { label: "Inside", color: "green" }, left: { label: "Left", color: "gray" }, turned_away: { label: "Talk to the door", color: "yellow" },
};

/** Why nobody can be added now, or null. The server decides; this only says it before the tap. */
function closedWhy(s: PartySettings, now = Date.now()): string | null {
  if (s.who_may_bring === "nobody") return "This event has no guests.";
  if (s.closes_at && Date.parse(s.closes_at) <= now) return "The guest list has closed.";
  return null;
}

async function share(url: string, title: string) {
  try {
    if (navigator.share) { await navigator.share({ title, url }); return; }
    await navigator.clipboard.writeText(url);
    toast.success("Link copied");
  } catch (err) {
    if ((err as { name?: string })?.name !== "AbortError") toast.error("The link couldn't be copied. Try again.");
  }
}

/** On the event page: the guests I bring, and the link I share. Nobody sees another member's guests here. */
export function MyGuests({ eventId, eventTitle }: { eventId: string; eventTitle: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const turn = useRef(0);
  const url = `/api/party/events/${eventId}/guests`;

  const load = useCallback(async () => {
    const mine = ++turn.current;
    setFailed(false);
    const res = await fetch(url, { cache: "no-store" }).catch(() => null);
    const body = res?.ok ? await res.json().catch(() => null) : null;
    if (mine !== turn.current) return;
    if (body) setData(body as Data); else setFailed(true);
  }, [url]);
  useEffect(() => { void load(); }, [load]);

  async function sharePass(g: Guest) {
    setBusy(g.id);
    const r = await mutate<{ url: string }>(`/api/party/guests/${g.id}/pass`, { body: {} }, { failure: "The pass link couldn't be made. Try again." });
    setBusy(null);
    if (r.ok) await share(r.data.url, `${g.name}'s pass for ${eventTitle}`);
  }
  async function shareInvite() {
    setBusy("link");
    const r = await mutate<{ url: string }>(url, { method: "PUT", body: {} }, { failure: "The link couldn't be made. Try again." });
    setBusy(null);
    if (r.ok) await share(r.data.url, `Join me at ${eventTitle}`);
  }
  async function remove(g: Guest) {
    setBusy(g.id);
    const r = await mutate(url, { method: "PATCH", body: { guestId: g.id, back: false } }, { failure: `${g.name} is still on your list. Try again.` });
    setBusy(null);
    if (!r.ok) return;
    setData((d) => d && { ...d, guests: d.guests.filter((x) => x.id !== g.id) });
    undoToast(`${g.name} is off your list`, async () => {
      const back = await mutate(url, { method: "PATCH", body: { guestId: g.id, back: true } }, { silent: true, failure: "They weren't put back. Try again." });
      if (!back.ok) return back.error;
      await load();
    }, { seconds: 8 });
  }

  if (failed && !data) return <Section title="Your guests"><ErrorState title="Your guests didn't load" description="Check your connection and try again." onRetry={() => void load()} /></Section>;
  if (!data) return null;
  const { guests, settings } = data;
  const why = closedWhy(settings);
  const left = settings.guests_per_member - guests.length;
  if (settings.who_may_bring === "nobody" && !data.keepsList) return null;
  return (
    <Section title="Your guests" action={data.keepsList ? <GuestSettings eventId={eventId} settings={settings} onSaved={() => void load()} /> : undefined}>
      <p className="m-0 text-2xl font-semibold tracking-tight">{guests.length} of {settings.guests_per_member} {settings.guests_per_member === 1 ? "guest" : "guests"}</p>
      {why && <p className="m-0 mt-1 text-sm text-muted">{why}</p>}
      {guests.length > 0 && (
        <ul className="m-0 mt-3 list-none divide-y divide-border border-y border-border p-0">
          {guests.map((g) => (
            <li key={g.id} className="flex min-h-14 items-center gap-2 py-1.5">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{g.name}</span>
              {g.status !== "invited" && <Badge label={STATUS[g.status]?.label ?? g.status} color={STATUS[g.status]?.color ?? "gray"} />}
              {g.status === "invited" && <>
                <Button size="sm" variant="secondary" loading={busy === g.id} aria-label={`Send ${g.name}'s pass`} onClick={() => void sharePass(g)}>Send pass</Button>
                <Button size="sm" variant="ghost" aria-label={`Take ${g.name} off your list`} disabled={busy === g.id} onClick={() => void remove(g)}>Remove</Button>
              </>}
            </li>
          ))}
        </ul>
      )}
      {!why && left > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button onClick={() => setAdding(true)}>Add a guest</Button>
          <Button variant="secondary" loading={busy === "link"} onClick={() => void shareInvite()}>Share one link</Button>
        </div>
      )}
      <QuickSheet<{ name: string }>
        open={adding}
        onClose={() => setAdding(false)}
        title="Add a guest"
        initial={{ name: "" }}
        submitLabel="Add to the list"
        steps={[{
          id: "name", question: "Who are you bringing?", help: "Their name as on their ID. You send them their pass next.",
          content: ({ values, set }) => <Input aria-label="Guest's name" autoComplete="off" maxLength={120} value={values.name} onChange={(e) => set({ name: e.target.value })} />,
          check: (v) => (v.name.trim() ? undefined : "Type your guest's name."),
        }]}
        onSubmit={async (values, { clientKey }) => {
          const r = await mutate<Guest>(url, { body: { id: clientKey, name: values.name.trim() } }, { silent: true, failure: "They weren't added. Try again." });
          if (!r.ok) return r.error;
          toast.success(`${values.name.trim()} is on your list`);
          void load();
        }}
      />
    </Section>
  );
}
