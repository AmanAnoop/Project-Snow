"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { AvatarStack, MemberIdentity } from "./avatar";
import { ErrorState, Skeleton } from "./feedback";
import type { PickerPerson } from "./people-picker";

export interface PreviewResult {
  people: PickerPerson[];
  /** When there are more people than were sent. */
  total?: number;
  /** One more fact: "$1,250 in all" */
  note?: string;
}

export interface LivePreviewProps {
  /** What will happen to them: "Can't RSVP to socials" */
  title: string;
  /** Changes whenever the answer could: `JSON.stringify(rule)`. */
  previewKey: string;
  /** Ask the server, with the same check the real save uses. */
  load: (signal: AbortSignal) => Promise<PreviewResult>;
  /** The count that matches what is on screen, or null while it is not known. Keep the save button off until then. */
  onReady?: (count: number | null) => void;
  /** Said when it reaches no one. */
  nobody?: string;
  /** A message, a charge or a page as others will see it. */
  children?: React.ReactNode;
  className?: string;
}

const PAUSE_MS = 300;

/** Shows who a change affects before it is saved. */
export function LivePreview({ title, previewKey, load, onReady, nobody = "No one right now", children, className }: LivePreviewProps) {
  const [shown, setShown] = React.useState<{ key: string; result: PreviewResult } | null>(null);
  const [failedKey, setFailedKey] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [all, setAll] = React.useState(false);
  const loadRef = React.useRef(load);
  const readyRef = React.useRef(onReady);
  React.useEffect(() => { loadRef.current = load; readyRef.current = onReady; });

  React.useEffect(() => {
    const controller = new AbortController();
    readyRef.current?.(null);
    setFailedKey(null);
    const timer = setTimeout(async () => {
      try {
        const result = await loadRef.current(controller.signal);
        if (controller.signal.aborted) return;
        setShown({ key: previewKey, result });
        readyRef.current?.(result.total ?? result.people.length);
      } catch (err) {
        if (controller.signal.aborted) return;
        console.error("[preview]", err);
        setFailedKey(previewKey);
      }
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [previewKey, attempt]);

  const failed = failedKey === previewKey;
  const checking = !failed && shown?.key !== previewKey;
  const result = shown?.result;
  const count = result ? result.total ?? result.people.length : 0;
  const listed = all ? result?.people ?? [] : [];

  return (
    <section aria-label={`Preview: ${title}`} aria-busy={checking || undefined} className={cn("rounded-card border border-border bg-bg-raised p-4", className)}>
      <p className="text-xs font-medium text-muted">Before you save</p>
      {failed ? (
        <ErrorState className="mt-2" title="Couldn't check who this affects" onRetry={() => setAttempt((n) => n + 1)} />
      ) : !result ? (
        <div className="mt-2" role="status"><span className="sr-only">Checking who this affects</span><Skeleton style={{ height: 28, width: 160 }} /></div>
      ) : (
        <div className={cn("mt-1 transition-opacity duration-fast", checking && "opacity-50")}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p role="status" className="text-[26px] font-semibold leading-8 tracking-tight">{checking ? "Checking…" : count === 0 ? nobody : count === 1 ? "1 person" : `${count} people`}</p>
              <p className="text-[13px] text-muted">{title}{result.note && !checking ? ` · ${result.note}` : ""}</p>
            </div>
            {result.people.length > 0 && <span aria-hidden><AvatarStack people={result.people} max={4} size="sm" /></span>}
          </div>
          {result.people.length > 0 && (
            <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="inline-flex min-h-11 items-center text-[13px] font-medium text-foreground underline underline-offset-4">{all ? "Hide names" : "See who"}</button>
          )}
          {listed.length > 0 && (
            <ul className="m-0 max-h-64 list-none overflow-y-auto p-0">
              {listed.map((p) => <li key={p.id} className="border-t border-border py-2"><MemberIdentity name={p.name} src={p.src} subtitle={p.detail} /></li>)}
              {count > listed.length && <li className="border-t border-border py-2 text-[13px] text-muted">and {count - listed.length} more</li>}
            </ul>
          )}
        </div>
      )}
      {children && <div className="mt-3 border-t border-border pt-3">{children}</div>}
    </section>
  );
}
