import { NextResponse } from "next/server";
import { moduleOff } from "@/app/api/interchapter/module-off";
import { dbError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data, error } = await supabase
    .from("interchapter_ideas")
    .select("*")
    .order("upvotes", { ascending: false })
    .limit(30);

  if (error) return dbError(error, { where: "interchapter.ideas.GET" });
  return NextResponse.json(data ?? []);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { orgId, title, description, ideaType, estimatedCost, riskLevel } = body;

  if (!orgId || !title) {
    return NextResponse.json({ error: "orgId and title required" }, { status: 400 });
  }
  const off = await moduleOff([orgId], "interchapter");
  if (off) return off;

  const denied = await requirePermission(supabase, orgId, "manage_events");
  if (denied) return denied;

  const { data: prof } = await supabase.from("profiles").select("full_name").eq("id", user.id).single();

  const { data, error } = await supabase
    .from("interchapter_ideas")
    .insert({
      org_id: orgId,
      poster_name: String(prof?.full_name ?? "Officer"),
      title,
      description: description || null,
      idea_type: ideaType ?? "mixer",
      estimated_cost: estimatedCost != null ? parseFloat(String(estimatedCost)) : null,
      risk_level: riskLevel ?? "low",
    })
    .select()
    .single();

  if (error) return dbError(error, { where: "interchapter.ideas.POST" });
  return NextResponse.json(data, { status: 201 });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, orgId } = await request.json();
  if (!id || !orgId) return NextResponse.json({ error: "id and orgId required" }, { status: 400 });
  const off = await moduleOff([orgId], "interchapter");
  if (off) return off;

  const { data: idea } = await supabase.from("interchapter_ideas").select("upvotes").eq("id", id).single();
  if (!idea) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const { data, error } = await supabase
    .from("interchapter_ideas")
    .update({ upvotes: (idea.upvotes ?? 0) + 1 })
    .eq("id", id)
    .select()
    .single();

  if (error) return dbError(error, { where: "interchapter.ideas.PATCH" });
  return NextResponse.json(data);
}
