"use client";

import { useEffect, useState } from "react";
import { LoadView, PageHeader, SavedMark, Section, SentenceEditor, useSavedValue, type SentencePart } from "@/components/ui";
import { useOrg } from "@/hooks/use-org";
import { mutate } from "@/lib/client/mutate";
import { DEFAULT_RIDE_SETTINGS, RIDE_SETTING_RANGE, type RideSettings } from "@/lib/rides/settings";

type Key = keyof RideSettings;
const number = (id: Key, label: string, unit: [string, string], quick: number[]): SentencePart => ({ id, kind: "number", label, unit, quick, min: RIDE_SETTING_RANGE[id][0], max: RIDE_SETTING_RANGE[id][1] });
const MINUTES: [string, string] = ["minute", "minutes"];

const RIDERS: SentencePart[][] = [
  ["We drive people home up to ", number("maxDestinationMinutes", "Longest drive", MINUTES, [10, 15, 20, 30]), " away."],
  ["A car waits ", number("noShowMinutes", "Wait at the pickup", MINUTES, [3, 5, 10]), " for someone who doesn't come out."],
  ["If nobody else is waiting, it leaves with one rider after ", number("soloWaitMinutes", "Wait for a second rider", MINUTES, [0, 3, 5]), "."],
  ["Each extra rider may add ", number("maxExtraMinutesPerRequest", "Extra time for each rider", MINUTES, [5, 8, 12]), " to the drive."],
  ["Nobody is passed over more than ", number("maxPasses", "Times passed over", ["time", "times"], [1, 2, 3]), "."],
];
const OFFICERS: SentencePart[][] = [
  ["Warn officers when someone has waited ", number("longWaitMinutes", "Long wait", MINUTES, [15, 20, 30]), "."],
  ["Last call starts by itself ", number("lastCallBeforeEndMinutes", "Start of last call", MINUTES, [15, 30, 45, 60]), " before the event ends. An officer can start it sooner."],
];
const POINTS: SentencePart[] = ["A driver gets ", number("driverPoints", "Points for driving", ["point", "points"], [0, 10, 20]), " for the night."];
const MORE: SentencePart[][] = [
  ["A trip out and back takes about ", number("tripMinutes", "Usual trip", MINUTES, [15, 25, 40]), ". The wait shown to riders goes by this."],
  ["Riders are chosen ", number("dispatchLeadMinutes", "How early riders are chosen", MINUTES, [0, 3, 5]), " before a car is back."],
  ["At last call, everyone who asks in the first ", number("lastCallTieMinutes", "Last call", MINUTES, [5, 10]), " counts as asking together. The farthest go first."],
  ["When filling a car, look at the next ", number("poolSize", "Riders looked at", ["request", "requests"], [6, 10, 14]), "."],
  ["Without a map, assume cars drive ", number("fallbackSpeedMph", "Speed without a map", ["mile an hour", "miles an hour"], [15, 20, 30]), "."],
  ["Without a map, count roads as ", { id: "fallbackRoadFactor", kind: "number", label: "Extra for roads without a map", unit: ["percent", "percent"], quick: [20, 30, 50], min: 0, max: 200 }, " longer than a straight line."],
];

/** Saved as 1.3, said as 30 percent. */
const PERCENT_MORE = { show: (saved: number) => Math.round((saved - 1) * 100), save: (shown: number) => (100 + shown) / 100 };
const AS_IS = { show: (n: number) => n, save: (n: number) => n };

/** Every number of the night as a sentence. It works without changing any of them. */
export function RideSettingsPage() {
  const { orgId } = useOrg();
  const [data, setData] = useState<{ settings: RideSettings; points: boolean } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!orgId) return;
    let current = true;
    setFailed(null);
    fetch(`/api/rides/settings?orgId=${orgId}`, { cache: "no-store" })
      .then(async (res) => ({ ok: res.ok, body: await res.json().catch(() => null) }), () => ({ ok: false, body: null }))
      .then(({ ok, body }) => { if (!current) return; if (ok) setData(body); else setFailed(typeof body?.error === "string" ? body.error : "Couldn't load the settings. Try again."); });
    return () => { current = false; };
  }, [orgId, turn]);
  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title="Ride settings" description="Rides work as they are. Tap a value to change it for your chapter." />
      <LoadView loading={!data && !failed} error={failed} onRetry={() => setTurn((n) => n + 1)}>{data && orgId && <Sentences key={orgId} orgId={orgId} saved={data.settings} canPoints={data.points} />}</LoadView>
    </div>
  );
}

function Sentences({ orgId, saved, canPoints }: { orgId: string; saved: RideSettings; canPoints: boolean }) {
  return (
    <>
      <Section title="For riders">{RIDERS.map((parts, i) => <Sentence key={i} orgId={orgId} saved={saved} parts={parts} />)}</Section>
      <Section title="For officers and drivers">
        {OFFICERS.map((parts, i) => <Sentence key={i} orgId={orgId} saved={saved} parts={parts} />)}
        <Sentence orgId={orgId} saved={saved} parts={POINTS} disabled={!canPoints} />
        {!canPoints && <p className="text-sm text-muted">Someone who manages points can change this.</p>}
      </Section>
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium underline underline-offset-4">More numbers</summary>
        {MORE.map((parts, i) => <Sentence key={i} orgId={orgId} saved={saved} parts={parts} />)}
      </details>
    </>
  );
}

/** One sentence saves by itself, and goes back when it couldn't. */
function Sentence({ orgId, saved, parts, disabled }: { orgId: string; saved: RideSettings; parts: SentencePart[]; disabled?: boolean }) {
  const key = (parts.find((p) => typeof p !== "string") as { id: Key }).id;
  const { show, save } = key === "fallbackRoadFactor" ? PERCENT_MORE : AS_IS;
  const value = useSavedValue(saved[key], async (next) => {
    const r = await mutate("/api/rides/settings", { method: "PATCH", body: { orgId, changes: { [key]: next } } }, { silent: true, failure: "That wasn't saved. Try again." });
    return r.ok ? undefined : r.error;
  });
  return (
    <div>
      <SentenceEditor parts={parts} values={{ [key]: show(value.value) }} disabled={disabled} onChange={(next) => value.set(save(Number(next[key])))} />
      <div className="flex min-h-5 items-center gap-3 text-xs text-muted">
        <SavedMark state={value.state} error={value.error} onRetry={value.retry} />
        {value.state === "idle" && value.value !== DEFAULT_RIDE_SETTINGS[key] && <span>Usually {show(DEFAULT_RIDE_SETTINGS[key])}</span>}
      </div>
    </div>
  );
}
