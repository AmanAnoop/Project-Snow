"use client";

import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Badge, Button, Card, CardHeader, Input } from "@/components/ui";

interface OwnerRequest {
  id: string;
  kind: "delete_account" | "export_data";
  status: "open" | "done" | "declined" | "withdrawn";
  details: string | null;
  requester_name: string;
  requester_email: string;
  created_at: string;
}

/**
 * Owners: account deletion and data copy requests from members. Handling one
 * is done by hand; marking it here only records the outcome and tells the
 * member.
 */
export function AccountRequestsOwner({ orgId }: { orgId: string }) {
  const [requests, setRequests] = useState<OwnerRequest[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/org/account-requests?org_id=${encodeURIComponent(orgId)}`).catch(() => null);
    if (res?.ok) {
      setRequests(((await res.json()) as { requests: OwnerRequest[] }).requests ?? []);
      setLoadFailed(false);
    } else {
      setRequests([]);
      setLoadFailed(true);
    }
  }, [orgId]);
  useEffect(() => { void load(); }, [load]);

  async function handle(id: string, status: "done" | "declined") {
    setBusy(id + status);
    const res = await fetch("/api/org/account-requests", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: id, status, note: notes[id] ?? "" }),
    });
    setBusy(null);
    const data = await res.json().catch(() => ({})) as { error?: string };
    if (!res.ok) { toast.error(data.error ?? "Could not save."); return; }
    toast.success(status === "done" ? "Marked as handled. The member was told." : "Declined. The member was told.");
    void load();
  }

  const open = (requests ?? []).filter((r) => r.status === "open");
  if (loadFailed) {
    return (
      <Card>
        <CardHeader title="Member requests" />
        <p className="text-sm text-red-600">Could not load member requests. Reload the page to try again.</p>
      </Card>
    );
  }
  if (requests === null || requests.length === 0) return null;

  return (
    <Card>
      <CardHeader title="Member requests" description={`${open.length} waiting`} />
      <p className="mb-3 text-sm text-muted-foreground">
        Nothing is deleted automatically. Keep the dues, payment and reimbursement records the chapter must retain.
      </p>
      <ul className="space-y-3">
        {requests.map((r) => (
          <li key={r.id} className="space-y-2 rounded-lg border border-border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <span className="font-medium">{r.requester_name || r.requester_email}</span>
                <span className="text-muted-foreground"> asked {r.kind === "delete_account" ? "to delete their account" : "for a copy of their data"}</span>
              </span>
              <Badge label={r.status === "open" ? "Waiting" : r.status === "done" ? "Handled" : r.status === "declined" ? "Declined" : "Taken back"} color={r.status === "open" ? "yellow" : "gray"} />
            </div>
            {r.details && <p className="text-muted-foreground">{r.details}</p>}
            {r.status === "open" && (
              <div className="flex flex-wrap items-end gap-2">
                <Input
                  label="Note to the member (optional)"
                  value={notes[r.id] ?? ""}
                  onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })}
                  className="min-w-[220px] flex-1"
                />
                <Button size="sm" loading={busy === r.id + "done"} onClick={() => handle(r.id, "done")}>Mark handled</Button>
                <Button size="sm" variant="secondary" loading={busy === r.id + "declined"} onClick={() => handle(r.id, "declined")}>Decline</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
