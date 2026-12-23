"use client";

import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Download } from "lucide-react";
import { Badge, Button, Card, CardHeader, Textarea, useConfirm } from "@/components/ui";

interface AccountRequest {
  id: string;
  kind: "delete_account" | "export_data";
  status: "open" | "done" | "declined" | "withdrawn";
  owner_note: string | null;
  created_at: string;
  organizations?: { name?: string } | null;
}

const KIND_LABEL = { delete_account: "Delete my account", export_data: "Copy of my data" } as const;
const STATUS_LABEL = { open: "Waiting", done: "Handled", declined: "Declined", withdrawn: "Taken back" } as const;

/**
 * Ask to delete your account or for a copy of your data. Each request goes to
 * the owners of your chapters; nothing is deleted automatically.
 */
export function LeaveRequestsCard() {
  const confirm = useConfirm();
  const [requests, setRequests] = useState<AccountRequest[]>([]);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/account/requests").catch(() => null);
    if (res?.ok) {
      setRequests(((await res.json()) as { requests: AccountRequest[] }).requests ?? []);
      setLoadFailed(false);
    } else {
      setLoadFailed(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function send(kind: AccountRequest["kind"]) {
    if (kind === "delete_account") {
      const ok = await confirm({
        title: "Ask to delete your account?",
        description: "The owners of your chapters will review it. Dues and payment records your chapter must keep stay on file. Nothing is deleted until an owner handles it.",
        confirmLabel: "Send request",
      });
      if (!ok) return;
    }
    setBusy(kind);
    const res = await fetch("/api/account/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, details }),
    });
    setBusy(null);
    const data = await res.json().catch(() => ({})) as { error?: string; message?: string };
    if (!res.ok) { toast.error(data.error ?? "Could not send your request."); return; }
    toast.success(data.message ?? "Request sent");
    setDetails("");
    void load();
  }

  async function withdraw(id: string) {
    setBusy(id);
    const res = await fetch(`/api/account/requests?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    setBusy(null);
    if (!res.ok) {
      const data = await res.json().catch(() => ({})) as { error?: string };
      toast.error(data.error ?? "Could not take back the request.");
      void load();
      return;
    }
    toast.success("Request taken back");
    void load();
  }

  return (
    <Card>
      <CardHeader title="Leave or get a copy of your data" icon={<Download size={16} />} />
      <p className="mb-3 text-sm text-muted-foreground">
        Ask the owners of your chapter to delete your account or send you a copy of what TouseOS holds about you.
        Records the chapter must keep, like dues and payments, stay on file.
      </p>
      <Textarea
        label="Anything the owners should know (optional)"
        rows={2}
        value={details}
        onChange={(e) => setDetails(e.target.value)}
      />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="secondary" loading={busy === "export_data"} onClick={() => send("export_data")}>Ask for a copy of my data</Button>
        <Button variant="secondary" loading={busy === "delete_account"} onClick={() => send("delete_account")}>Ask to delete my account</Button>
      </div>
      {loadFailed && <p className="mt-3 text-sm text-red-600">Could not load your earlier requests. Reload the page to try again.</p>}
      {requests.length > 0 && (
        <ul className="mt-4 space-y-2">
          {requests.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2 text-sm">
              <span>
                {KIND_LABEL[r.kind]}
                {r.organizations?.name ? <span className="text-muted-foreground"> · {r.organizations.name}</span> : null}
                {r.owner_note ? <span className="block text-xs text-muted-foreground">{r.owner_note}</span> : null}
              </span>
              <span className="flex items-center gap-2">
                <Badge label={STATUS_LABEL[r.status]} color={r.status === "open" ? "yellow" : r.status === "done" ? "green" : "gray"} />
                {r.status === "open" && (
                  <Button size="sm" variant="ghost" loading={busy === r.id} onClick={() => withdraw(r.id)}>Take back</Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
