"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import toast from "react-hot-toast";
import { Button, ConfirmDialog, LoadView, LocalTime, PageHeader, Section, undoToast } from "@/components/ui";
import { FEATURE_GROUPS, featureName, isChosen, type ChapterFeature } from "@/lib/chapter-features";
import { OPT_IN_MODULES } from "@/lib/platform-feature-flags";
import { mutate } from "@/lib/client/mutate";

interface Data {
  org: { id: string; name: string };
  modules: Record<string, unknown>;
  platform: Record<string, boolean>;
  /** Why a finished feature can't be turned on right now. */
  notNow?: Record<string, string>;
  history: Array<{ id: string; at: string; by: string; changes: Record<string, unknown> }>;
}
const FLAGS_PAGE = "/platform-admin?tab=flags";
const listed = FEATURE_GROUPS.map((g) => ({ name: g.name, features: g.features.filter((f) => f.state !== "building") })).filter((g) => g.features.length > 0);
const planned = FEATURE_GROUPS.flatMap((g) => g.features.filter((f) => f.state === "building"));

/** One chapter's features in plain words. A tap shows what will change, then saves, with a way back. */
export function ChapterFeatures({ orgId }: { orgId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ feature: ChapterFeature; on: boolean } | null>(null);
  // Closing keeps the question on the way out, so the keyboard goes back to the switch it came from.
  const [open, setOpen] = useState(false);
  const ask = (next: { feature: ChapterFeature; on: boolean }) => { setAsking(next); setOpen(true); };
  const turn = useRef(0);

  const load = useCallback(async () => {
    const mine = ++turn.current;
    setFailed(null);
    const res = await fetch(`/api/platform-admin/org-modules?org_id=${encodeURIComponent(orgId)}`, { cache: "no-store" }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (mine !== turn.current) return;
    if (res?.ok && body) setData(body);
    else setFailed(typeof body?.error === "string" ? body.error : "Couldn't load this chapter's features.");
  }, [orgId]);
  useEffect(() => { void load(); }, [load]);

  /** Saves one feature. A sentence when it couldn't. */
  const save = useCallback(async (key: string, on: boolean): Promise<string | undefined> => {
    const r = await mutate<{ modules: Record<string, unknown> }>("/api/platform-admin/org-modules", { method: "PATCH", body: { orgId, modules: { [key]: on } } }, { silent: true, failure: "That wasn't changed. Try again." });
    if (!r.ok) return r.error;
    setData((now) => now && { ...now, modules: r.data.modules });
    void load();
  }, [orgId, load]);

  if (!data) return <LoadView loading={!failed} error={failed} onRetry={() => void load()}>{null}</LoadView>;
  const { feature, on } = asking ?? {};
  return (
    <div className="max-w-2xl space-y-6">
      <Link href="/platform-admin" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted"><ArrowLeft size={14} aria-hidden /> Platform admin</Link>
      <PageHeader title={`Features for ${data.org.name}`} description="Turn one on for this chapter only. People see it the next time they open a page." />
      {failed && <p role="alert" className="text-sm font-medium text-error">{failed} This may be out of date.</p>}

      {listed.map((group) => (
        <Section key={group.name} title={group.name}>
          <ul className="m-0 list-none divide-y divide-border p-0">
            {group.features.map((f) => {
              // Something not ready counts as on only when someone really turned it on, never by default.
              const chosen = f.state === "blocked" ? data.modules[f.key] === true && OPT_IN_MODULES.includes(f.key) : isChosen(f.key, data.modules);
              const platformOff = data.platform[f.key] === false;
              const notNow = data.notNow?.[f.key];
              return (
                <li key={f.key} className="space-y-2 py-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold">{f.name}</h3>
                      <p className="text-sm font-medium">
                        {f.state === "blocked" && !chosen ? "Not ready" : chosen && !platformOff ? "On" : chosen ? "Chosen, but hidden: the platform switch is off" : "Off"}
                      </p>
                    </div>
                    {f.state === "ready" ? (
                      <button
                        type="button" role="switch" disabled={Boolean(notNow) && !chosen} aria-describedby={notNow ? `${f.key}-not-now` : undefined} aria-checked={chosen} aria-label={`${f.name} for ${data.org.name}`} onClick={() => ask({ feature: f, on: !chosen })}
                        className="flex h-11 w-16 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
                      >
                        <span aria-hidden className={`flex h-7 w-12 items-center rounded-full border p-0.5 transition-colors duration-fast ${chosen ? "justify-end border-ink bg-ink" : "justify-start border-[var(--color-text-tertiary)] bg-bg-subtle"}`}>
                          <span className={`size-5 rounded-full ${chosen ? "bg-ink-foreground" : "bg-[var(--color-text-tertiary)]"}`} />
                        </span>
                      </button>
                    ) : chosen && f.state === "blocked" && <Button variant="secondary" className="min-h-11" onClick={() => ask({ feature: f, on: false })}>Turn off</Button>}
                  </div>
                  {f.state === "blocked" ? <p className="text-sm text-muted">{f.why}</p> : <Notices feature={f} />}
                  {notNow && <p id={`${f.key}-not-now`} className="text-sm font-medium">{chosen ? `It is on for this chapter, but look at this: ${notNow}` : notNow}</p>}
                  {f.state === "ready" && <p className="text-sm text-muted">Platform switch: {platformOff ? <>off. <Link className="inline-flex min-h-11 items-center font-medium text-foreground underline underline-offset-4" href={FLAGS_PAGE}>Open Feature flags</Link></> : "on"}</p>}
                </li>
              );
            })}
          </ul>
        </Section>
      ))}

      <details>
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium underline underline-offset-4">Still being built ({planned.length})</summary>
        <ul className="m-0 list-none divide-y divide-border p-0">
          {planned.map((f) => <li key={f.key} className="py-2 text-sm"><span className="font-medium">{f.name}</span> <span className="text-muted">{f.members}</span></li>)}
        </ul>
      </details>
      <p className="text-sm text-muted">The phone app is one app for every chapter, so it isn&apos;t chosen here.</p>

      <Section title="Recent changes">
        {data.history.length === 0 && <p className="text-sm text-muted">Nothing was changed for this chapter yet.</p>}
        <ul className="m-0 list-none divide-y divide-border p-0">
          {data.history.map((entry) => (
            <li key={entry.id} className="py-2 text-sm">
              {Object.entries(entry.changes).map(([key, value]) => `${featureName(key)} turned ${value === true ? "on" : "off"}`).join(", ")}
              <span className="block text-muted">{entry.by}, <LocalTime iso={entry.at} /></span>
            </li>
          ))}
        </ul>
      </Section>

      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title={feature ? `Turn ${on ? "on" : "off"} ${feature.name}?` : ""}
        description={feature ? (on ? `For ${data.org.name} only.` : `${data.org.name} stops seeing it. Nothing they saved is deleted.`) : undefined}
        confirmLabel={on ? "Turn on" : "Turn off"}
        onConfirm={async () => {
          if (!feature || on === undefined) return;
          const reason = await save(feature.key, on);
          if (reason) return reason;
          // Something that isn't ready can't be turned on again, so there is no Undo for it.
          if (feature.state !== "ready") toast.success(`${feature.name} is off for ${data.org.name}`);
          else undoToast(`${feature.name} is ${on ? "on" : "off"} for ${data.org.name}`, () => save(feature.key, !on), { seconds: 8 });
        }}
      >
        {feature && on && (
          <div className="space-y-2 text-sm">
            <Notices feature={feature} />
            {data.platform[feature.key] === false && <p className="font-medium">The platform switch is off, so nobody sees it until you also turn it on in Feature flags.</p>}
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

function Notices({ feature }: { feature: ChapterFeature }) {
  return (
    <dl className="m-0 space-y-1 text-sm">
      <div><dt className="inline font-medium">Members: </dt><dd className="m-0 inline text-muted">{feature.members}</dd></div>
      {feature.officers && <div><dt className="inline font-medium">Officers: </dt><dd className="m-0 inline text-muted">{feature.officers}</dd></div>}
      <div><dt className="inline font-medium">Set up first: </dt><dd className="m-0 inline text-muted">{feature.setup ?? "Nothing."}</dd></div>
    </dl>
  );
}
