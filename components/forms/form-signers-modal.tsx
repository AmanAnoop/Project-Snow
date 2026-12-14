"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, Download } from "lucide-react";
import toast from "react-hot-toast";
import { Badge, Button, EmptyState, Modal, Skeleton } from "@/components/ui";
import { mutate, toastResponseError } from "@/lib/client/mutate";
import { formatInZone } from "@/lib/datetime";
import type { FormSignerReport } from "@/lib/form-signers-server";

/** Officers: signed / not signed for one form, with a "Remind" button. */
export function FormSignersModal({
  orgId,
  formId,
  timeZone,
  onClose,
  onExport,
  onReminded,
}: {
  orgId: string;
  formId: string | null;
  timeZone: string;
  onClose: () => void;
  onExport?: () => void;
  onReminded?: () => void;
}) {
  const [report, setReport] = useState<FormSignerReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [reminding, setReminding] = useState(false);

  const load = useCallback(async (id: string) => {
    setLoading(true);
    const res = await fetch(`/api/forms/${id}/signers?org_id=${encodeURIComponent(orgId)}`);
    if (res.ok) setReport((await res.json()) as FormSignerReport);
    else {
      setReport(null);
      void toastResponseError(res, "Couldn't load who has signed");
    }
    setLoading(false);
  }, [orgId]);

  useEffect(() => {
    if (formId) void load(formId);
    else setReport(null);
  }, [formId, load]);

  async function remind() {
    if (!formId) return;
    setReminding(true);
    const r = await mutate<{ message: string }>(`/api/forms/${formId}/signers`, { method: "POST", body: { orgId } }, { failure: "Couldn't send reminders" });
    setReminding(false);
    if (r.ok) {
      toast.success(r.data.message);
      onReminded?.();
    }
  }

  const audienceText = report?.audience === "event"
    ? `Members going to ${report.event?.title ?? "the event"}`
    : report?.audience === "chapter"
      ? "Every active member and new member"
      : "Not required — anyone may fill it in";

  return (
    <Modal
      open={Boolean(formId)}
      onClose={onClose}
      title={report ? `Who signed: ${report.form.title}` : "Who signed"}
      size="md"
      footer={
        <div className="flex gap-2 w-full flex-wrap">
          {onExport && <Button variant="secondary" icon={<Download size={14} />} onClick={onExport}>Export CSV</Button>}
          {report && report.audience !== "none" && report.notSigned.length > 0 && (
            <Button icon={<Bell size={14} />} loading={reminding} onClick={remind}>
              Remind {report.notSigned.length}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose} className="ml-auto">Close</Button>
        </div>
      }
    >
      {loading || !report ? (
        <div className="space-y-2"><Skeleton className="h-6" /><Skeleton className="h-24" /></div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 items-center text-sm">
            <span className="text-muted-foreground">{audienceText}</span>
            {report.form.due_date && (
              <Badge
                label={`${report.overdue ? "Overdue · was due" : "Due"} ${formatInZone(report.form.due_date, "date", timeZone)}`}
                color={report.overdue && report.notSigned.length > 0 ? "red" : "gray"}
              />
            )}
          </div>

          {report.audience !== "none" && (
            <section aria-labelledby="not-signed-heading">
              <h3 id="not-signed-heading" className="text-sm font-medium mb-2">Not signed ({report.notSigned.length})</h3>
              {report.notSigned.length === 0 ? (
                <p className="text-sm text-muted-foreground">Everyone has signed.</p>
              ) : (
                <ul className="text-sm space-y-1">
                  {report.notSigned.map((p) => (
                    <li key={p.memberId} className="flex justify-between gap-2">
                      <span>{p.name}</span>
                      {!p.userId && <span className="text-xs text-muted-foreground">no account — can&apos;t be reminded</span>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <section aria-labelledby="signed-heading">
            <h3 id="signed-heading" className="text-sm font-medium mb-2">Signed ({report.signed.length})</h3>
            {report.signed.length === 0 ? (
              <EmptyState title="No one has signed yet" />
            ) : (
              <ul className="text-sm space-y-1">
                {report.signed.map((p) => (
                  <li key={p.memberId} className="flex justify-between gap-2">
                    <span>{p.name}</span>
                    {p.submittedAt && <span className="text-xs text-muted-foreground">{formatInZone(p.submittedAt, "dateTime", timeZone)}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}
