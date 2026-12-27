"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { MAX_CO_HOSTS } from "@/lib/event-cohosts";

export interface CoHost {
  id: string;
  name: string;
}

/** Picks the chapters an event is held with. Opened by the "+ Co-host" chip on the fast New event page. */
export function EventCoHosts({ orgId, value, onChange }: { orgId: string; value: CoHost[]; onChange: (next: CoHost[]) => void }) {
  const [chapters, setChapters] = useState<CoHost[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setFailed(false);
    fetch(`/api/interchapter/orgs?exclude_org_id=${encodeURIComponent(orgId)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const rows = (await res.json()) as Array<{ id: string; name: string; campus?: string | null }>;
        if (current) setChapters(rows.map((o) => ({ id: o.id, name: o.campus ? `${o.name}, ${o.campus}` : o.name })));
      })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [orgId, attempt]);

  const left = (chapters ?? []).filter((c) => !value.some((v) => v.id === c.id));
  return (
    <div role="group" aria-label="Co-hosts" className="flex flex-col gap-2">
      {value.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {value.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                aria-label={`Remove ${c.name}`}
                onClick={() => onChange(value.filter((v) => v.id !== c.id))}
                className="inline-flex min-h-11 items-center gap-1 rounded-full border border-border px-3 text-[13px] text-foreground hover:bg-bg-subtle"
              >
                {c.name} <X size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {failed ? (
        <div className="flex items-center gap-3">
          <p role="alert" className="m-0 text-[13px] text-foreground">Couldn&apos;t load the chapters.</p>
          <Button type="button" size="sm" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
        </div>
      ) : value.length < MAX_CO_HOSTS && (
        <SearchableCombobox
          key={value.length}
          label={value.length ? "Add another chapter" : "Co-host chapter"}
          placeholder={chapters ? "Search chapters" : "Loading chapters…"}
          disabled={!chapters}
          value=""
          options={left.map((c) => ({ value: c.id, label: c.name }))}
          onChange={(id) => {
            const picked = left.find((c) => c.id === id);
            if (picked) onChange([...value, picked]);
          }}
        />
      )}
      <p className="m-0 text-[13px] text-muted">Shown on your event. It doesn&apos;t give the other chapter access or tell them.</p>
    </div>
  );
}
