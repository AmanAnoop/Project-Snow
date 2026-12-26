import { csvRow } from "@/lib/csv";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  // Chapter-wide export: one-night incident helpers are not included.
  const denied = await requirePermission(supabase, orgId, "manage_incidents");
  if (denied) return denied;

  const { data, error } = await supabase
    .from("incident_reports")
    .select("id, severity, status, description, incident_date, is_anonymous, created_at")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const rows = data ?? [];
  const header = "id,severity,status,incident_date,is_anonymous,created_at,description\n";
  const csv = header + rows.map((r) =>
    csvRow([r.id, r.severity, r.status, r.incident_date, r.is_anonymous ? "yes" : "no", r.created_at, r.description]),
  ).join("\n");

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="incidents-${orgId.slice(0, 8)}.csv"`,
    },
  });
}
