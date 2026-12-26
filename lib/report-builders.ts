export type ReportRow = Record<string, string | number | boolean | null | undefined>;

export const REPORT_META: Record<string, { title: string; description: string }> = {
  roster: { title: "Roster", description: "Active members with contact and status fields" },
  "unpaid-balances": { title: "Unpaid balances", description: "Pending, partial, and overdue payment records" },
  "nme-progress": { title: "NME progress", description: "Member education completion overview" },
  dues: { title: "Dues", description: "All payment records with amounts and status" },
  tasks: { title: "Tasks", description: "Open and completed tasks with assignees" },
  pnm: { title: "PNM pipeline", description: "Recruitment leads and status" },
  budget: { title: "Budget", description: "Budget lines with variance" },
  "semester-rewind": { title: "Semester rewind", description: "Term summary metrics" },
  attendance: { title: "Attendance", description: "Event RSVPs and check-ins" },
  reimbursements: { title: "Reimbursements", description: "Reimbursement requests and payment status" },
  alumni: { title: "Alumni", description: "Alumni contacts and giving history" },
  waivers: { title: "Waivers", description: "Member waiver status" },
};

export async function loadReport(type: string, orgId: string, signal?: AbortSignal): Promise<ReportRow[]> {
  const response = await fetch(`/api/reports/${encodeURIComponent(type)}?orgId=${encodeURIComponent(orgId)}`, { signal });
  if (!response.ok) throw new Error("The report could not be loaded.");
  const data = await response.json();
  return data.rows;
}

export function serializeReportCsv(rows: ReportRow[]) {
  const columns = Object.keys(rows[0] ?? {});
  function cell(value: ReportRow[string]) {
    let text = String(value ?? "");
    const formulaPrefix = /^[\u0000-\u0020\s]*[=+@\-＝＋＠－]|^[\t\r\n]/u;
    if (typeof value === "string" && formulaPrefix.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }
  return [columns.map(cell).join(","), ...rows.map((row) => columns.map((key) => cell(row[key])).join(","))].join("\r\n");
}

export function downloadReportCsv(filename: string, rows: ReportRow[]) {
  const url = URL.createObjectURL(new Blob([serializeReportCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
