"use client";

import { useState } from "react";
import Link from "next/link";
import {
  BarChart2, Download, ExternalLink, FileText,
} from "lucide-react";
import {
  Badge, Button, Card, CardHeader, PageHeader, RowsSkeleton, Select, Tabs,
} from "@/components/ui";
import { orgTypeLabel } from "@/lib/utils";
import { downloadReportCsv, loadReport } from "@/lib/report-builders";
import toast from "react-hot-toast";
import { usePermissions } from "@/hooks/use-permissions";
import { useOrg } from "@/hooks/use-org";
import { Alert } from "@/components/ui";

export default function ReportsPage() {
  const { can, loading: permLoading } = usePermissions();
  const { orgId, orgName, orgType } = useOrg();
  const [tab, setTab] = useState("core");
  const [loading, setLoading] = useState(false);
  const [reportType, setReportType] = useState("roster");

  async function runReport() {
    if (!orgId) return;
    if (!can("view_reports")) return;
    setLoading(true);

    try {
      const rows = await loadReport(reportType, orgId);
      if (!rows.length) {
        toast("There are no rows in this report.");
        return;
      }
      downloadReportCsv(`${orgName}-${reportType}.csv`, rows);
      toast.success("Report downloaded.");
    } catch {
      toast.error("The report could not be downloaded.");
    } finally {
      setLoading(false);
    }
  }

  const isGreek = orgType === "fraternity" || orgType === "sorority";
  const isSports = orgType === "club_sports";

  const PREVIEW_REPORTS = [
    { id: "roster", label: "Roster preview", description: "Browse active members before exporting" },
    { id: "unpaid-balances", label: "Unpaid balances", description: "Pending and overdue payment records" },
    { id: "dues", label: "Dues", description: "Full payment ledger" },
    { id: "tasks", label: "Tasks", description: "Task status and assignees" },
    { id: "budget", label: "Budget", description: "Budget vs actual variance" },
    { id: "semester-rewind", label: "Semester rewind", description: "Term summary metrics" },
    { id: "nme-progress", label: "New member education", description: "Required module completion by member" },
    ...(isGreek ? [{ id: "pnm", label: "Recruitment", description: "Recruits and where each one stands" }] : []),
  ];

  const REPORTS = {
    core: [
      { id: "roster", label: "Roster report", description: "Full member directory with all profile fields, status, and payment info" },
      { id: "dues", label: "Dues report", description: "All payment records with member info, amounts, and statuses" },
      { id: "attendance", label: "Attendance report", description: "Event RSVPs and check-in history for all members" },
      { id: "reimbursements", label: "Reimbursement report", description: "All reimbursement requests with status and amounts" },
      { id: "budget", label: "Budget report", description: "Budget lines with budgeted vs actual amounts and variance" },
      { id: "tasks", label: "Task report", description: "All tasks with status, priority, assignee, and due dates" },
    ],
    greek: [
      { id: "pnm", label: "Recruitment report", description: "Every recruit with their stage, contact info and whether they agreed to texts" },
      { id: "alumni", label: "Alumni list", description: "Full alumni database with giving history and career info" },
    ],
    sports: [
      { id: "waivers", label: "Waiver completion report", description: "All waiver statuses by member and waiver type" },
    ],
  };

  const visibleReports = [
    ...REPORTS.core,
    ...(isGreek ? REPORTS.greek : []),
    ...(isSports ? REPORTS.sports : []),
  ];

  const canViewReports = !permLoading && can("view_reports");

  return (
    <div className="ds-page-stack">
      <PageHeader
        title="Reports"
        description={`Export ${orgTypeLabel(orgType)} data as CSV`}
      />

      {permLoading && <div role="status"><span className="sr-only">Loading</span><RowsSkeleton faces={false} /></div>}

      {!canViewReports && !permLoading && (
        <Alert type="warning" title="Limited access" description="Officer or advisor roles can export chapter reports. You can still view your own profile data in Account." />
      )}

      {canViewReports && (
        <div className="grid sm:grid-cols-3 gap-3">
          {PREVIEW_REPORTS.map((report) => (
            <Link key={report.id} href={`/reports/${report.id}`}>
              <Card padding="sm" className="h-full hover:border-greek-300 transition-colors cursor-pointer">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-medium text-sm">{report.label}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">{report.description}</p>
                  </div>
                  <ExternalLink size={14} className="text-greek-600 flex-shrink-0 mt-0.5" />
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}

      {canViewReports && <><Card>
        <CardHeader title="Generate report" icon={<BarChart2 size={16} />} />
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[200px]">
            <Select
              label="Report type"
              value={reportType}
              onChange={(e) => setReportType(e.target.value)}
              options={visibleReports.map((r) => ({ value: r.id, label: r.label }))}
            />
          </div>
          <Button
            onClick={runReport}
            loading={loading}
            disabled={!canViewReports}
            icon={<Download size={14} />}
            className="flex-shrink-0"
          >
            Export CSV
          </Button>
        </div>
        {visibleReports.find((r) => r.id === reportType)?.description && (
          <p className="text-xs text-muted-foreground mt-2">
            {visibleReports.find((r) => r.id === reportType)?.description}
          </p>
        )}
      </Card>

      <Tabs
        tabs={[
          { id: "core", label: "Core" },
          ...(isGreek ? [{ id: "greek", label: "Greek" }] : []),
          ...(isSports ? [{ id: "sports", label: "Sports" }] : []),
        ]}
        active={tab}
        onChange={setTab}
      />

      <div className="grid sm:grid-cols-2 gap-3">
        {(tab === "core" ? REPORTS.core : tab === "greek" ? REPORTS.greek : REPORTS.sports).map((report) => (
          <Card
            key={report.id}
            padding="sm"
            className={`cursor-pointer transition-colors hover:border-greek-300 ${reportType === report.id ? "border-greek-400 bg-greek-50 dark:bg-greek-950/20" : ""}`}
            onClick={() => setReportType(report.id)}
          >
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-greek-50 dark:bg-greek-950/30 flex items-center justify-center text-greek-600 flex-shrink-0">
                <FileText size={14} />
              </div>
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <p className="font-medium text-sm">{report.label}</p>
                  {reportType === report.id && <Badge label="Selected" color="green" />}
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">{report.description}</p>
              </div>
            </div>
          </Card>
        ))}
      </div></>}
    </div>
  );
}
