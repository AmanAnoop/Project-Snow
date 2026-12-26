import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { requireAnyPermission } from "@/lib/api-org-role";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const orgId = searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const { data, error } = await supabase
    .from("philanthropy_campaigns")
    .select("*")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  if (error) return dbError(error, { where: "philanthropy.GET" });
  return NextResponse.json(data);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const {
    orgId, title, description, goalAmount, beneficiary,
    startDate, endDate, publicPageSlug,
  } = body;

  if (!orgId || !title) {
    return NextResponse.json({ error: "orgId and title required" }, { status: 400 });
  }

  const denied = await requireAnyPermission(supabase, orgId, ["manage_events", "manage_payments"]);
  if (denied) return denied;

  const { data, error } = await supabase.from("philanthropy_campaigns").insert({
    org_id: orgId,
    title,
    description: description || null,
    goal_amount: goalAmount != null ? parseFloat(String(goalAmount)) : null,
    beneficiary: beneficiary || null,
    start_date: startDate || null,
    end_date: endDate || null,
    is_active: true,
    public_page_slug: publicPageSlug,
  }).select().single();

  if (error) return dbError(error, { where: "philanthropy.POST" });

  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: "philanthropy_campaign_created",
    resource_type: "philanthropy_campaigns",
    resource_id: data.id,
    metadata: { title },
  });

  return NextResponse.json(data, { status: 201 });
}
