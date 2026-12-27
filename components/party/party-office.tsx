"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, CircleAlert, CircleCheck } from "lucide-react";
import { IncidentForm } from "@/components/events/incident-form";
import { GuestBlocks } from "@/components/party/guest-blocks";
import { GuestSettings, type PartySettings } from "@/components/party/guest-settings";
import { PrintButton } from "@/components/payments/print-button";
import { Button, LoadView, PageHeader, Section } from "@/components/ui";
import { formatInZone } from "@/lib/datetime";
import type { DoorCounts } from "@/lib/party/door";

export interface PartyReady {
  event: string; starts_at: string; ends_at: string; time_zone: string | null; keeps_list: boolean; settings: PartySettings | null; guests: number;
  door: string[]; monitors: string[]; shifts: boolean; risk_open: boolean; counts: DoorCounts;
}
interface Line { who: string; why: string | null; at: string; by: string }
export interface PartyReport {
  first_in: string | null; last_step: string | null; people: number; members: number; guests: number; recruits: number; entries: number; exits: number; ids_checked: number;
  peak: { inside: number; at: string } | null; refusals: Line[]; let_in_anyway: Line[]; staff: Array<{ name: string; steps: number }>; incidents: number | null;
}
const DEFAULTS: PartySettings = { guests_per_member: 1, who_may_bring: "members", closes_at: null, capacity: null, host_inside_first: false };
const REFRESH_MS = 10_000;

/** One page for the officers of a party: what is missing before, who is inside during, and the report after. */
export function PartyOffice({ eventId, orgId }: { eventId: string; orgId: string }) {
  const [data, setData] = useState<{ ready: PartyReady; report: PartyReport } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    const res = await fetch(`/api/party/events/${eventId}/office`, { cache: "no-store" }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (mine !== turn.current) return;
    if (res?.ok && body) { setData(body); setFailed(null); } else setFailed(typeof body?.error === "string" ? body.error : "This didn't load. Check your connection.");
  }, [eventId]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);
  if (!data) return <LoadView loading={!failed} error={failed} onRetry={() => void load()}>{null}</LoadView>;

  const { ready, report } = data;
  const zone = ready.time_zone ?? undefined, over = Date.now() > Date.parse(ready.ends_at), started = report.entries > 0;
  const at = (iso: string | null) => (iso ? formatInZone(iso, "time", zone) : "—");
  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <div>
        <Link href={`/events/${eventId}`} className="inline-flex min-h-11 items-center gap-1 text-[13px] font-medium text-muted no-underline print:hidden"><ChevronLeft size={16} aria-hidden />{ready.event}</Link>
        <PageHeader title={over ? "How the night went" : "Party door"} description={`${ready.event} · ${formatInZone(ready.starts_at, "dateTime", zone)}`} action={over ? <PrintButton /> : undefined} />
        {failed && <p role="alert" className="m-0 text-sm font-medium text-error">{failed} What you see may be old.</p>}
      </div>

      {!over && (
        <Section title="Inside now">
          <p className="m-0 text-5xl font-semibold tabular-nums tracking-tight">{ready.counts.inside}{ready.counts.capacity !== null && <span className="ml-2 text-xl font-medium text-muted">of {ready.counts.capacity}</span>}</p>
          <p className="m-0 mt-1 text-sm text-muted">{ready.counts.members} members · {ready.counts.guests} guests · {ready.counts.recruits} recruits</p>
          <p className="m-0 mt-2 text-sm">On the door: {ready.door.length ? ready.door.join(", ") : "nobody named yet"}</p>
          {ready.shifts && <p className="m-0 mt-1 text-sm">Sober monitors: {ready.monitors.length ? ready.monitors.join(", ") : "nobody signed up yet"}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button asChild size="lg"><Link href={`/events/${eventId}/checkin`}>Open the door</Link></Button>
            <Button size="lg" variant="secondary" aria-expanded={reporting} onClick={() => setReporting((v) => !v)}>Report an incident</Button>
          </div>
          {reporting && <div className="mt-3"><IncidentForm orgId={orgId} eventId={eventId} onSent={() => { setReporting(false); void load(); }} /></div>}
        </Section>
      )}

      {!over && !started && <Readiness eventId={eventId} ready={ready} onChanged={() => void load()} />}

      {(over || started) && (
        <Section title={over ? "The night in numbers" : "So far"}>
          <dl className="m-0 divide-y divide-border">
            {([
              ["People who came", `${report.people} (${report.members} members, ${report.guests} guests, ${report.recruits} recruits)`],
              ["Most inside at once", report.peak ? `${report.peak.inside} at ${at(report.peak.at)}` : "—"],
              ["First in, last step", `${at(report.first_in)} to ${at(report.last_step)}`],
              ["Left before the end", String(report.exits)], ["IDs checked", String(report.ids_checked)],
              ...(report.incidents !== null ? [["Incident reports", String(report.incidents)]] : []),
              ["Worked the door", report.staff.length ? report.staff.map((x) => x.name).join(", ") : "—"],
            ] as Array<[string, string]>).map(([name, value]) => (
              <div key={name} className="flex items-baseline justify-between gap-4 py-2.5 text-sm"><dt className="text-muted">{name}</dt><dd className="m-0 text-right font-medium">{value}</dd></div>
            ))}
          </dl>
          <Lines title="Turned away" none="Nobody was turned away." lines={report.refusals} at={at} />
          <Lines title="Let in with a note" none="Nobody needed a note." lines={report.let_in_anyway} at={at} />
          {over && <p className="m-0 mt-4 text-xs text-muted">From the door log. A step that was undone isn&apos;t in it. To save a PDF, choose Print and then Save as PDF.</p>}
        </Section>
      )}
      {ready.keeps_list && <div className="print:hidden"><GuestBlocks orgId={orgId} /></div>}
    </div>
  );
}

function Lines({ title, none, lines, at }: { title: string; none: string; lines: Line[]; at: (iso: string) => string }) {
  return (
    <div className="mt-4">
      <h3 className="m-0 text-sm font-semibold">{title}</h3>
      {lines.length === 0 ? <p className="m-0 mt-1 text-sm text-muted">{none}</p> : (
        <ul className="m-0 mt-1 list-none divide-y divide-border p-0">
          {lines.map((l, i) => <li key={i} className="py-2 text-sm"><span className="font-medium">{l.who}</span>: {l.why}<span className="block text-xs text-muted">{at(l.at)}, {l.by}</span></li>)}
        </ul>
      )}
    </div>
  );
}

/** What is set and what is missing before the doors open. Each missing thing opens its fix. */
function Readiness({ eventId, ready, onChanged }: { eventId: string; ready: PartyReady; onChanged: () => void }) {
  const s = ready.settings;
  const rules = (label: string) => (ready.keeps_list ? <GuestSettings eventId={eventId} settings={s ?? DEFAULTS} onSaved={onChanged} label={label} /> : undefined);
  const items: Array<{ ok: boolean; text: string; fix?: React.ReactNode }> = [
    { ok: s !== null, text: s ? (s.who_may_bring === "nobody" ? "No guests at this event" : `${ready.guests} on the guest list, up to ${s.guests_per_member} for each ${s.who_may_bring === "officers" ? "officer" : "member"}`) : "Nobody has set the guest rules", fix: rules(s ? "Change" : "Set the rules") },
    { ok: s?.capacity != null, text: s?.capacity != null ? `${s.capacity} people fit inside` : "The door doesn't know how many people fit", fix: s?.capacity != null ? undefined : rules("Set the number") },
    { ok: ready.door.length > 0, text: ready.door.length ? `On the door: ${ready.door.join(", ")}` : "Nobody is named for the door", fix: ready.door.length ? undefined : <Button asChild size="sm" variant="secondary"><Link href={`/events/${eventId}`}>Name someone</Link></Button> },
    ...(ready.shifts ? [{ ok: ready.monitors.length > 0, text: ready.monitors.length ? `Sober monitors: ${ready.monitors.join(", ")}` : "No sober monitor has signed up" }] : []),
    { ok: !ready.risk_open, text: ready.risk_open ? "The event still needs its risk approval" : "Risk approval is done or not needed", fix: ready.risk_open ? <Button asChild size="sm" variant="secondary"><Link href={`/events/${eventId}?tab=plan`}>Open the checklist</Link></Button> : undefined },
  ];
  const missing = items.filter((i) => !i.ok).length;
  return (
    <Section title={missing === 0 ? "Ready to open" : `${missing} ${missing === 1 ? "thing" : "things"} left before you open`}>
      <ul className="m-0 list-none divide-y divide-border p-0">
        {items.map((i) => (
          <li key={i.text} className="flex min-h-14 items-center gap-3 py-2 text-sm">
            {i.ok ? <CircleCheck size={18} className="shrink-0 text-success" aria-label="Done" /> : <CircleAlert size={18} className="shrink-0 text-warning" aria-label="Missing" />}
            <span className="min-w-0 flex-1">{i.text}</span>{i.fix}
          </li>
        ))}
      </ul>
    </Section>
  );
}
