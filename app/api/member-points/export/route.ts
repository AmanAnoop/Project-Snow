import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/api/errors";
import { fetchAllRows } from "@/lib/supabase/paging";
import { requirePermission } from "@/lib/api-org-role";

function lastName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  return parts.length > 1 ? parts[parts.length - 1] : parts[0] ?? "";
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const orgId = searchParams.get("org_id");
  const category = searchParams.get("category");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const denied = await requirePermission(supabase, orgId, "manage_points");
  if (denied) return denied;

  // Every page of both lists, in id order. One query returns at most 1,000 rows.
  const [{ data: members, error: membersError }, { data: entries, error: entriesError }] = await Promise.all([
    fetchAllRows<{ id: string; full_name: string | null }>(() => supabase
      .from("member_profiles")
      .select("id, full_name")
      .eq("org_id", orgId)
      .in("membership_status", ["active", "new_member", "admin"])),
    fetchAllRows<{ id: string; member_id: string; points: number | null; entry_type: string | null; category: string | null }>(() => supabase
      .from("member_point_entries")
      .select("id, member_id, points, entry_type, category")
      .eq("org_id", orgId)),
  ]);

  // A file with missing points would look complete.
  const failed = membersError ?? entriesError;
  if (failed) return dbError(failed, { where: "member-points.export", fallback: "Couldn't make the file. Try again." });

  const totals = new Map<string, number>();
  const byCategory = new Map<string, Map<string, number>>();

  for (const e of entries ?? []) {
    const mid = String(e.member_id);
    const pts = Number(e.points ?? 0) * (e.entry_type === "deduction" ? -1 : 1);
    totals.set(mid, (totals.get(mid) ?? 0) + pts);

    const cat = String(e.category ?? "General").trim() || "General";
    if (!byCategory.has(cat)) byCategory.set(cat, new Map());
    const catMap = byCategory.get(cat)!;
    catMap.set(mid, (catMap.get(mid) ?? 0) + pts);
  }

  const rows = (members ?? []).map((m) => {
    const total = totals.get(String(m.id)) ?? 0;
    const catPts = category
      ? (byCategory.get(category)?.get(String(m.id)) ?? 0)
      : total;
    return {
      name: String(m.full_name ?? "Member"),
      total,
      categoryPoints: catPts,
    };
  });

  const order = { sensitivity: "base" } as const;
  rows.sort((a, b) => lastName(a.name).localeCompare(lastName(b.name), undefined, order) || a.name.localeCompare(b.name, undefined, order));

  const catLabel = category ?? "All categories";
  const header = `Last name,Full name,Total points,${catLabel} points`;
  const lines = rows.map((r) => {
    const parts = r.name.split(/\s+/);
    const ln = parts.length > 1 ? parts[parts.length - 1] : parts[0];
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    return [esc(ln ?? ""), esc(r.name), String(r.total), String(r.categoryPoints)].join(",");
  });

  const csv = [header, ...lines].join("\n");
  const filename = `points-standings${category ? `-${category.replace(/[^a-z0-9]+/gi, "-")}` : ""}.csv`;

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
