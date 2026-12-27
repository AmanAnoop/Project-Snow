import { NextResponse } from "next/server";
import { z } from "zod";
import { dbError } from "@/lib/api/errors";
import { uuid } from "@/lib/api/org-route";
import { plainError } from "@/lib/api/plain-error";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";

const NOT_RETURNED = "We couldn't mark that as returned. It is still signed out.";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const { data: items, error } = await supabase
    .from("sports_equipment")
    .select("*")
    .eq("org_id", orgId)
    .order("item_name");

  if (error) return dbError(error, { where: "equipment.GET" });

  const ids = (items ?? []).map((i) => i.id);
  let assignments: unknown[] = [];
  if (ids.length > 0) {
    const { data: assigns } = await supabase
      .from("sports_equipment_assignments")
      .select("*, member_profiles(full_name), sports_equipment(item_name)")
      .in("equipment_id", ids)
      .is("returned_at", null);
    assignments = assigns ?? [];
  }

  const { data: members } = await supabase
    .from("member_profiles")
    .select("id, full_name")
    .eq("org_id", orgId)
    .eq("membership_status", "active");

  return NextResponse.json({
    equipment: items ?? [],
    assignments,
    members: members ?? [],
  });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { orgId, action } = body;
  if (!orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });

  const denied = await requirePermission(supabase, orgId, "manage_equipment");
  if (denied) return denied;

  if (action === "add_item") {
    const { itemName, category, quantityTotal, storageLocation, notes } = body;
    const qty = Math.max(1, parseInt(String(quantityTotal), 10) || 1);
    const { data, error } = await supabase.from("sports_equipment").insert({
      org_id: orgId,
      item_name: itemName,
      category: category ?? "equipment",
      quantity_total: qty,
      quantity_available: qty,
      storage_location: storageLocation || null,
      notes: notes || null,
    }).select().single();
    if (error) return dbError(error, { where: "equipment.POST" });
    return NextResponse.json({ item: data }, { status: 201 });
  }

  if (action === "issue") {
    const { equipmentId, memberId, jerseyNumber, uniformSize } = body;
    const result = await issueOne(supabase, orgId, equipmentId, memberId, jerseyNumber, uniformSize);
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ assignment: result.assignment }, { status: 201 });
  }

  if (action === "issue_bulk") {
    const { equipmentId, memberIds, jerseyNumber, uniformSize } = body;
    if (!equipmentId || !Array.isArray(memberIds) || memberIds.length === 0) {
      return NextResponse.json({ error: "equipmentId and memberIds required" }, { status: 400 });
    }

    const { data: equip } = await supabase
      .from("sports_equipment")
      .select("item_name")
      .eq("id", equipmentId)
      .eq("org_id", orgId)
      .maybeSingle();

    if (!equip) return NextResponse.json({ error: ISSUE_REFUSED.no_item.error }, { status: 404 });

    let issued = 0;
    let tried = 0;
    const errors: string[] = [];

    for (const memberId of memberIds) {
      const result = await issueOne(supabase, orgId, equipmentId, memberId, jerseyNumber, uniformSize);
      // Stock is out: nobody after this one can have it.
      if ("outcome" in result && result.outcome === "none_left") break;
      tried += 1;
      if ("error" in result) errors.push(result.error);
      else issued += 1;
    }

    if (tried === 0) return NextResponse.json({ error: ISSUE_REFUSED.none_left.error }, { status: 400 });

    return NextResponse.json({
      issued,
      skipped: memberIds.length - tried,
      errors,
      itemName: equip.item_name,
    }, { status: 201 });
  }

  if (action === "return" || action === "return_bulk") {
    const ids = z.array(uuid).max(500).safeParse(action === "return" ? [body.assignmentId] : body.assignmentIds);
    if (!ids.success) return NextResponse.json({ error: "Pick what was returned, then try again." }, { status: 400 });
    if (ids.data.length === 0) return NextResponse.json({ returned: 0 });
    // Marked returned and put back in stock in one locked step, for this team's items only (migration 305).
    const { data, error } = await supabase.rpc("return_team_equipment", {
      p_org_id: orgId,
      p_assignment_ids: ids.data,
      p_condition: action === "return" ? body.condition ?? "good" : "good",
    });
    if (error) return dbError(error, { where: "equipment.return", fallback: NOT_RETURNED });
    const { found, returned } = data as { found: number; returned: number };
    if (found === 0) return NextResponse.json({ error: "We couldn't find that item in this team's equipment." }, { status: 404 });
    // Already returned, by an earlier tap or by someone else: that is what was asked for.
    return NextResponse.json(action === "return" ? { success: true } : { returned });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}

const ISSUE_REFUSED: Record<string, { error: string; status: number }> = {
  none_left: { error: "No units available", status: 400 },
  already_has: { error: "Member already has this item", status: 409 },
  no_item: { error: "We couldn't find that item in this team's equipment.", status: 404 },
  not_on_team: { error: "That person is not on this team.", status: 404 },
};

/** Checked, recorded and counted in one locked step (migration 332). */
async function issueOne(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  equipmentId: string,
  memberId: string,
  jerseyNumber?: string,
  uniformSize?: string,
): Promise<{ assignment: unknown } | { error: string; status: number; outcome?: string }> {
  const { data, error } = await supabase.rpc("issue_team_equipment", {
    p_org_id: orgId,
    p_equipment_id: equipmentId,
    p_member_id: memberId,
    p_jersey_number: jerseyNumber || null,
    p_uniform_size: uniformSize || null,
  });
  if (error) {
    const failed = plainError(error);
    return { error: failed.message, status: failed.status };
  }
  const { outcome, assignment_id } = data as { outcome: string; assignment_id?: string };
  if (outcome !== "issued") return { ...ISSUE_REFUSED[outcome], outcome };

  const { data: assignment } = await supabase
    .from("sports_equipment_assignments")
    .select("*, member_profiles(full_name), sports_equipment(item_name)")
    .eq("id", assignment_id)
    .maybeSingle();
  return { assignment };
}
