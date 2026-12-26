"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import { Button, Card, ErrorState, PageHeader } from "@/components/ui";
import { useOrg } from "@/hooks/use-org";
import { usePermissions } from "@/hooks/use-permissions";
import { downloadReportCsv, loadReport, REPORT_META, type ReportRow } from "@/lib/report-builders";
import toast from "react-hot-toast";

export default function ReportDetailPage() {
  const params = useParams();
  const type = String(params.type);
  const { orgId, orgName } = useOrg();
  const meta = Object.hasOwn(REPORT_META, type) ? REPORT_META[type] : undefined;
  const { can, loading: permissionsLoading } = usePermissions();
  const allowed = can("view_reports");
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!orgId || !meta || permissionsLoading || !allowed) return;
    const controller = new AbortController();
    setRows([]);
    setFailed(false);
    setLoading(true);
    loadReport(type, orgId, controller.signal).then(setRows).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [orgId, type, meta, retry, permissionsLoading, allowed]);

  if (!meta) {
    return (
      <div className="p-8 text-center">
        <p className="text-muted-foreground">Unknown report type.</p>
        <Link href="/reports" className="text-greek-600 text-sm hover:underline">← Back to reports</Link>
      </div>
    );
  }

  if (!permissionsLoading && !allowed) return <ErrorState title="You do not have access to reports" />;

  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];

  return (
    <div className="ds-page-stack">
      <Link href="/reports" className="inline-flex items-center gap-1 text-sm text-greek-600 hover:underline">
        <ArrowLeft size={14} /> All reports
      </Link>
      <PageHeader
        title={meta.title}
        description={meta.description}
        action={
          <Button
            size="sm"
            icon={<Download size={14} />}
            disabled={loading || rows.length === 0}
            onClick={() => { downloadReportCsv(`${orgName}-${type}.csv`, rows); toast.success("Report downloaded."); }}
          >
            Export CSV
          </Button>
        }
      />
      <Card padding="none">
        {failed ? (
          <ErrorState title="Could not load the report" onRetry={() => setRetry((value) => value + 1)} />
        ) : loading ? (
          <div className="p-8 text-center text-muted-foreground text-sm">Loading preview…</div>
        ) : rows.length === 0 ? (
          <div className="p-8 text-center text-muted-foreground text-sm">No data for this report.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-surface-1">
                  {headers.map((h) => (
                    <th key={h} className="text-left px-4 py-2 font-medium text-xs text-muted-foreground">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 50).map((row, i) => (
                  <tr key={i} className="border-b border-border hover:bg-surface-1">
                    {headers.map((h) => (
                      <td key={h} className="px-4 py-2 whitespace-nowrap">{String(row[h] ?? "")}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > 50 && (
              <p className="text-xs text-muted-foreground p-3 border-t border-border">
                Showing 50 of {rows.length} rows. Export CSV for the full dataset.
              </p>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
