"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import { Alert, Button, Card, EmptyState, LoadView, PageHeader, PageSkeleton, RowsSkeleton } from "@/components/ui";
import { useOrg } from "@/hooks/use-org";
import { usePermissions } from "@/hooks/use-permissions";
import { downloadReportCsv, loadReport, REPORT_META, type ReportRow } from "@/lib/report-builders";
import toast from "react-hot-toast";

export default function ReportDetailPage() {
  const params = useParams();
  const type = String(params.type);
  const { orgId, orgName } = useOrg();
  const { can, loading: permissionsLoading } = usePermissions();

  if (!Object.hasOwn(REPORT_META, type)) {
    return (
      <EmptyState title="We don't have that report" action={<Button asChild variant="secondary"><Link href="/reports" className="no-underline">See all reports</Link></Button>} />
    );
  }
  if (permissionsLoading) return <PageSkeleton stats={0} rows={6} />;
  if (!orgId || !can("view_reports")) return <Alert type="warning" title="You don't have access to reports" description="Ask your chapter president if you need one." />;

  return <ReportPreview key={`${orgId}:${type}`} type={type} orgId={orgId} orgName={orgName} />;
}

function ReportPreview({ type, orgId, orgName }: { type: string; orgId: string; orgName: string }) {
  const meta = REPORT_META[type];
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    setRows([]);
    setFailed(false);
    setLoading(true);
    loadReport(type, orgId, controller.signal).then((data) => {
      if (!controller.signal.aborted) setRows(data);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [orgId, type, retry]);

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
        <LoadView
          loading={loading && !failed}
          error={failed}
          errorTitle="The report didn't load"
          onRetry={() => setRetry((value) => value + 1)}
          skeleton={<div className="px-4 py-1"><RowsSkeleton rows={6} faces={false} /></div>}
          empty={rows.length === 0 && <EmptyState className="px-4" title="Nothing in this report yet" />}
        >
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
        </LoadView>
      </Card>
    </div>
  );
}
