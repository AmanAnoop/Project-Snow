import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { getMemberRole, requireAnyPermission } from "@/lib/api-org-role";

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  if (!(await getMemberRole(supabase, user.id, orgId))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data: member } = await supabase
    .from("member_profiles")
    .select("id")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .maybeSingle();

  const [modulesRes, progressRes] = await Promise.all([
    supabase.from("nme_modules").select("*").eq("org_id", orgId).order("order_index", { ascending: true }),
    member
      ? supabase.from("nme_progress").select("*").eq("member_id", member.id)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (modulesRes.error) {
    return NextResponse.json({ error: modulesRes.error.message }, { status: 500 });
  }

  const progress = progressRes.data ?? [];
  const completedIds = new Set(progress.filter((p) => p.completed).map((p) => String(p.module_id)));

  const modules = modulesRes.data ?? [];
  const required = modules.filter((m) => m.is_required);
  const requiredComplete = required.filter((m) => completedIds.has(String(m.id))).length;

  return NextResponse.json({
    modules,
    progress,
    completedModuleIds: Array.from(completedIds),
    requiredTotal: required.length,
    requiredComplete,
    allRequiredDone: required.length === 0 || requiredComplete >= required.length,
  });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, title, description, content, isRequired, orderIndex, quizQuestions } = await request.json();
  if (!orgId || !title) return NextResponse.json({ error: "orgId and title required" }, { status: 400 });

  const denied = await requireAnyPermission(supabase, orgId, ["manage_nme", "edit_roster"]);
  if (denied) return denied;

  const { data, error } = await supabase.from("nme_modules").insert({
    org_id: orgId,
    title: String(title).trim(),
    description: description || null,
    content: content || null,
    is_required: isRequired ?? true,
    order_index: orderIndex ?? 0,
    quiz_questions: Array.isArray(quizQuestions) ? quizQuestions : [],
  }).select().single();

  if (error) return dbError(error, { where: "nme.modules.POST" });
  return NextResponse.json(data, { status: 201 });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, orgId, title, description, content, isRequired, orderIndex, quizQuestions, isHidden, order } = await request.json();
  if (Array.isArray(order) && orgId) {
    const denied = await requireAnyPermission(supabase, orgId, ["manage_nme", "edit_roster"]);
    if (denied) return denied;
    const { error } = await supabase.rpc("nme_reorder", { p_org_id: orgId, p_ids: order });
    if (error) return dbError(error, { where: "nme.modules.reorder" });
    return NextResponse.json({ success: true });
  }
  if (!id || !orgId) return NextResponse.json({ error: "id and orgId required" }, { status: 400 });

  const denied = await requireAnyPermission(supabase, orgId, ["manage_nme", "edit_roster"]);
  if (denied) return denied;

  const updates: Record<string, unknown> = {};
  if (title !== undefined) updates.title = String(title).trim();
  if (description !== undefined) updates.description = description || null;
  if (content !== undefined) updates.content = content || null;
  if (isRequired !== undefined) updates.is_required = Boolean(isRequired);
  if (orderIndex !== undefined) updates.order_index = Number(orderIndex);
  if (quizQuestions !== undefined) updates.quiz_questions = quizQuestions;
  if (isHidden !== undefined) updates.is_hidden = Boolean(isHidden);

  const { data, error } = await supabase
    .from("nme_modules")
    .update(updates)
    .eq("id", id)
    .eq("org_id", orgId)
    .select()
    .single();

  if (error) return dbError(error, { where: "nme.modules.PATCH" });
  return NextResponse.json(data);
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  const orgId = searchParams.get("org_id");
  if (!id || !orgId) return NextResponse.json({ error: "id and org_id required" }, { status: 400 });

  const denied = await requireAnyPermission(supabase, orgId, ["manage_nme", "edit_roster"]);
  if (denied) return denied;

  const { data: removed, error } = await supabase
    .from("nme_modules").delete().eq("id", id).eq("org_id", orgId).select("id");
  if (error) return dbError(error, { where: "nme.modules.DELETE" });
  if (!removed?.length) return NextResponse.json({ error: "We couldn't delete that module." }, { status: 404 });
  return NextResponse.json({ success: true });
}
