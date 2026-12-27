"use client";

import { Check } from "lucide-react";
import { Button, ProgressBar } from "@/components/ui";
import type { UploadItem } from "@/hooks/use-uploads";

/** Each file with its own bar, and in words why one wasn't used. */
export function UploadList({ items, onRetry, onClear }: { items: UploadItem[]; onRetry: (id: string) => void; onClear: () => void }) {
  if (items.length === 0) return null;
  const busy = items.some((i) => i.state === "waiting" || i.state === "sending");
  return (
    <div className="space-y-2 rounded-xl border border-border bg-card p-3">
      <ul className="m-0 max-h-64 list-none space-y-2 overflow-y-auto p-0" aria-label="Uploads" aria-live="polite">
        {items.map((item) => (
          <li key={item.id} className="text-sm">
            <div className="flex min-h-9 items-center justify-between gap-3">
              <span className="min-w-0 truncate">{item.name} <span className="text-muted-foreground">to {item.place}</span></span>
              {item.state === "saved" && <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"><Check size={14} aria-hidden /> Saved</span>}
              {item.state === "waiting" && <span className="shrink-0 text-xs text-muted-foreground">Waiting</span>}
              {item.state === "failed" && <Button size="sm" variant="secondary" disabled={busy} onClick={() => onRetry(item.id)} aria-label={`Try again: ${item.name}`}>Try again</Button>}
            </div>
            {item.state === "sending" && <ProgressBar value={item.progress} ariaLabel={item.name} />}
            {item.reason && <p className="text-xs font-medium text-error">{item.reason}</p>}
          </li>
        ))}
      </ul>
      {!busy && <Button size="sm" variant="ghost" onClick={onClear}>Clear the list</Button>}
    </div>
  );
}
