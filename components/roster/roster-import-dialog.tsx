"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { Badge, Button, Modal } from "@/components/ui";
import {
  outcomeLabel,
  summarizePlan,
  type ImportPlan,
} from "@/components/roster/roster-import-plan";

interface RosterImportDialogProps {
  orgId: string;
  /** Parsed spreadsheet rows; null closes the dialog. */
  rows: Array<Record<string, unknown>> | null;
  /** The preview the server returned for these rows. */
  preview: ImportPlan | null;
  onClose: () => void;
  onImported: (plan: ImportPlan) => void;
}

/** Shows what an import will change and saves it only when the officer confirms. */
export function RosterImportDialog({ orgId, rows, preview, onClose, onImported }: RosterImportDialogProps) {
  const [saving, setSaving] = useState(false);
  const open = Boolean(rows && preview);
  const adding = preview ? (preview.counts.add ?? 0) + (preview.counts.restore ?? 0) : 0;
  const skipped = preview?.rows.filter((r) => r.outcome.startsWith("skip_")) ?? [];

  async function confirm() {
    if (!rows) return;
    setSaving(true);
    const res = await fetch("/api/members/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, rows, commit: true }),
    });
    setSaving(false);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error((data as { error?: string }).error ?? "The import did not save. Nothing was changed.");
      return;
    }
    onImported(data as ImportPlan);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Check the import"
      description={preview ? summarizePlan(preview) : undefined}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={confirm} loading={saving} disabled={adding === 0}>
            {adding === 0 ? "Nobody to add" : `Add ${adding} ${adding === 1 ? "person" : "people"}`}
          </Button>
        </>
      }
    >
      {preview && (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Everyone is added as a general member. Seats are given separately, in Settings.
            You can undo this import for 7 days.
          </p>
          {skipped.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium text-foreground">
                {skipped.length} {skipped.length === 1 ? "row" : "rows"} will be skipped
              </p>
              <ul className="max-h-72 space-y-1 overflow-y-auto">
                {skipped.map((r) => (
                  <li key={r.index} className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-1">
                    <span className="min-w-0 truncate">
                      <span className="text-muted-foreground">Row {r.index}: </span>
                      {r.full_name || "No name"}
                      {r.email ? <span className="text-muted-foreground"> · {r.email}</span> : null}
                    </span>
                    <Badge label={outcomeLabel(r.outcome)} color={r.outcome === "skip_removed" ? "red" : "gray"} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
