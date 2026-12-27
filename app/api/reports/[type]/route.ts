import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";
import { collectPages } from "@/lib/cron-auth";
import { waiverSourceLabel } from "@/lib/sports-waiver-types";
import { applyProfileVisibility, filterRosterMembers, MEMBER_PUBLIC_COLUMNS, mergePrivateDetails, type MemberPrivateDetails } from "@/lib/member-filters";
import type { MemberProfile } from "@/types";
import { formatDate } from "@/lib/utils";
import { REPORT_META } from "@/lib/report-builders";

async function reportRows(supabase: SupabaseClient, orgId: string, type: string, userId: string, financeAccess: boolean) {
  switch (type) {
    case "roster": {
      const [publicRows, officer] = await Promise.all([
        collectPages((first, last) => supabase.from("member_profiles").select(MEMBER_PUBLIC_COLUMNS)
          .eq("org_id", orgId).order("full_name").order("id").range(first, last)),
        supabase.rpc("is_org_officer", { p_org_id: orgId }),
      ]);
      if (officer.error) throw officer.error;
      const members = filterRosterMembers(publicRows as unknown as MemberProfile[]);
      const privateDetails: MemberPrivateDetails[] = [];
      for (let offset = 0; offset < members.length; offset += 200) {
        const ids = members.slice(offset, offset + 200).map((member) => member.id);
        const { data, error } = await supabase.rpc("member_private_details", { p_org_id: orgId, p_member_ids: ids });
        if (error) throw error;
        privateDetails.push(...(data ?? []));
      }
      const visible = applyProfileVisibility(mergePrivateDetails(members, privateDetails),
        { userId, isOfficer: officer.data === true });
      return visible.map((m) => ({
        "Full Name": m.full_name,
        "Preferred Name": m.preferred_name ?? "",
        Email: m.email,
        Phone: m.phone ?? "",
        Role: m.role,
        Status: m.membership_status,
        "Class Year": m.class_year ?? "",
        "Graduation Year": m.graduation_year ?? "",
        Major: m.major ?? "",
        Hometown: m.hometown ?? "",
        "Payment Status": m.payment_status,
        "Attendance %": m.attendance_rate,
        "Forms Completed": `${m.forms_completed}/${m.forms_required}`,
        Committees: Array.isArray(m.committees) ? (m.committees as string[]).join(", ") : "",
        "Emergency Contact": m.emergency_contact_name ?? "",
        "Emergency Phone": m.emergency_contact_phone ?? "",
      }));
    }
    case "dues": {
      const rows = await collectPages((first, last) => supabase.from("payments").select("*, member_profiles(full_name,email)")
        .eq("org_id", orgId).order("due_date").order("id").range(first, last));
      return (rows as unknown as Record<string, unknown>[]).map((p) => ({
        Member: (p.member_profiles as Record<string, unknown>)?.full_name ?? "—",
        Email: (p.member_profiles as Record<string, unknown>)?.email ?? "—",
        Amount: p.amount,
        "Paid Amount": p.paid_amount,
        Status: p.status,
        "Due Date": p.due_date ?? "",
        "Paid At": p.paid_at ?? "",
        Method: p.method,
      }));
    }
    case "unpaid-balances": {
      const rows = await collectPages((first, last) => supabase.from("payments").select("*, member_profiles(full_name,email)")
        .eq("org_id", orgId).in("status", ["pending", "partial", "overdue"]).order("due_date").order("id").range(first, last));
      return (rows as unknown as Record<string, unknown>[]).map((p) => ({
        Member: (p.member_profiles as Record<string, unknown>)?.full_name ?? "—",
        Email: (p.member_profiles as Record<string, unknown>)?.email ?? "—",
        Amount: Number(p.amount),
        Paid: Number(p.paid_amount ?? 0),
        Balance: Math.max(0, Number(p.amount) - Number(p.paid_amount ?? 0)),
        Status: p.status,
        "Due Date": p.due_date ?? "",
      }));
    }
    case "attendance": {
      const rows = await collectPages((first, last) => supabase.from("event_rsvps").select("status, checked_in, events!inner(org_id,title,starts_at), member_profiles(full_name)")
        .eq("events.org_id", orgId).order("id").range(first, last));
      return rows.map((row) => {
        const { events, member_profiles } = row as unknown as {
          events: { title: string; starts_at: string };
          member_profiles: { full_name: string } | null;
        };
        return {
          Member: member_profiles?.full_name ?? "—",
          Event: events.title,
          Date: formatDate(events.starts_at),
          RSVP: row.status,
          "Checked In": row.checked_in ? "Yes" : "No",
        };
      });
    }
    case "reimbursements": {
      const rows = await collectPages((first, last) => {
        const query = supabase.from("reimbursements").select("*").eq("org_id", orgId);
        if (!financeAccess) query.eq("submitted_by", userId);
        return query.order("created_at", { ascending: false }).order("id").range(first, last);
      });
      return (rows as unknown as Record<string, unknown>[]).map((r) => ({
        Submitter: r.submitted_by_name ?? "—",
        Amount: r.amount,
        Category: r.category,
        Description: r.description,
        Status: r.status,
        "Receipt": r.receipt_url ? "Yes" : "No",
        "Submitted": formatDate(String(r.created_at)),
        "Paid At": r.paid_at ? formatDate(String(r.paid_at)) : "",
      }));
    }
    case "pnm": {
      const rows = await collectPages((first, last) => supabase.from("pnm_leads").select("*")
        .eq("org_id", orgId).order("created_at", { ascending: false }).order("id").range(first, last));
      return (rows as unknown as Record<string, unknown>[]).map((p) => ({
        Name: p.full_name,
        Email: p.email ?? "",
        Phone: p.phone ?? "",
        Status: p.status,
        "Class Year": p.class_year ?? "",
        Major: p.major ?? "",
        Hometown: p.hometown ?? "",
        "Referral Source": p.referral_source ?? "",
        "SMS Consent": p.communication_consent ? "Yes" : "No",
        "Opted Out": p.opted_out ? "Yes" : "No",
        Campaign: p.campaign ?? "",
        Tags: Array.isArray(p.tags) ? (p.tags as string[]).join(", ") : "",
        Created: formatDate(String(p.created_at)),
      }));
    }
    case "alumni": {
      const rows = await collectPages((first, last) => supabase.from("alumni_profiles").select("*")
        .eq("org_id", orgId).order("full_name").order("id").range(first, last));
      return (rows as unknown as Record<string, unknown>[]).map((a) => ({
        Name: a.full_name,
        Email: a.email ?? "",
        Phone: a.phone ?? "",
        "Graduation Year": a.graduation_year ?? "",
        "Pledge Class": a.pledge_class ?? "",
        City: a.city ?? "",
        State: a.state ?? "",
        "Career Field": a.career_field ?? "",
        Employer: a.employer ?? "",
        "Giving History": a.giving_history ?? 0,
        "Mentorship Interest": a.mentorship_interest ? "Yes" : "No",
      }));
    }
    case "waivers": {
      const rows = await collectPages((first, last) => supabase.from("sports_waivers").select("*, member_profiles(full_name)")
        .eq("org_id", orgId).order("id").range(first, last));
      return (rows as unknown as Record<string, unknown>[]).map((w) => ({
        Member: (w.member_profiles as Record<string, unknown>)?.full_name ?? "—",
        "Waiver Type": String(w.waiver_type).replace(/_/g, " "),
        Status: w.status,
        "Signed At": w.signed_at ? formatDate(String(w.signed_at)) : "",
        How: w.status === "completed" ? waiverSourceLabel(w) : "",
        "Expires At": w.expires_at ? formatDate(String(w.expires_at)) : "",
      }));
    }
    case "tasks": {
      const rows = await collectPages((first, last) => supabase.from("tasks").select("*")
        .eq("org_id", orgId).neq("status", "cancelled").order("priority").order("due_date", { nullsFirst: false }).order("id").range(first, last));
      return (rows as unknown as Record<string, unknown>[]).map((t) => ({
        Title: t.title,
        Status: t.status,
        Priority: t.priority,
        Assignee: t.assignee_name ?? "",
        "Due Date": t.due_date ? formatDate(String(t.due_date)) : "",
        Tags: Array.isArray(t.tags) ? (t.tags as string[]).join(", ") : "",
        Completed: t.completed_at ? formatDate(String(t.completed_at)) : "",
      }));
    }
    case "budget": {
      const lines = await collectPages((first, last) => supabase.from("budget_lines")
        .select("*, budgets!inner(org_id,label,archived_at,created_at)")
        .eq("budgets.org_id", orgId).is("budgets.archived_at", null)
        .order("created_at", { referencedTable: "budgets", ascending: false })
        .order("type", { ascending: false }).order("category").order("id").range(first, last));
      return lines.map((line) => ({
        Budget: (line.budgets as unknown as { label: string }).label,
        Category: line.category,
        Type: line.type,
        Description: line.description ?? "",
        Budgeted: Number(line.budgeted),
        Actual: Number(line.actual),
        Variance: Number(line.actual) - Number(line.budgeted),
      }));
    }
    case "nme-progress": {
      const [required, members, progress] = await Promise.all([
        collectPages((first, last) => supabase.from("nme_modules").select("id")
          .eq("org_id", orgId).eq("is_required", true).order("id").range(first, last)),
        collectPages((first, last) => supabase.from("member_profiles").select("id, full_name, email")
          .eq("org_id", orgId).in("membership_status", ["active", "new_member"])
          .order("full_name").order("id").range(first, last)),
        collectPages((first, last) => supabase.from("nme_progress").select("member_id, module_id")
          .eq("org_id", orgId).eq("completed", true).order("id").range(first, last)),
      ]);
      const ids = new Set(required.map(({ id }) => id));
      const completed = new Map<string, number>();
      for (const row of progress) {
        if (ids.has(row.module_id)) completed.set(row.member_id, (completed.get(row.member_id) ?? 0) + 1);
      }
      return members.map((member) => ({
        Member: member.full_name,
        Email: member.email,
        "Required done": `${completed.get(member.id) ?? 0}/${required.length}`,
        Complete: (completed.get(member.id) ?? 0) >= required.length ? "Yes" : "No",
      }));
    }
    default:
      return [];
  }
}

export async function GET(request: Request, context: { params: Promise<{ type: string }> }) {
  const { type } = await context.params;
  if (!Object.hasOwn(REPORT_META, type)) {
    return NextResponse.json({ error: "Report not found." }, { status: 404 });
  }
  const orgId = new URL(request.url).searchParams.get("orgId");
  if (!orgId) return NextResponse.json({ error: "Choose a chapter." }, { status: 400 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to open reports." }, { status: 401 });
  const denied = await requirePermission(supabase, orgId, "view_reports");
  if (denied) return denied;
  let financeAccess = false;
  if (type === "budget" || type === "reimbursements") {
    const { data, error } = await supabase.rpc("effective_permissions", { p_org_id: orgId });
    if (error) return NextResponse.json({ error: "Couldn't check your access. Try again." }, { status: 503 });
    const grants = new Set(data ?? []);
    financeAccess = ["manage_budget", "manage_payments", "view_payments"].some((grant) => grants.has(grant));
    if (type === "budget" && !financeAccess) {
      return NextResponse.json({ error: "You do not have access to this report." }, { status: 403 });
    }
  }
  try {
    const rows = await reportRows(supabase, orgId, type, user.id, financeAccess);
    return NextResponse.json({ rows }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "The report could not be loaded." }, { status: 500 });
  }
}
