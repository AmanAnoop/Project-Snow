import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { syncFormsRequiredCount } from "@/lib/forms-required-sync";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const orgId = searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const { data, error } = await supabase
    .from("forms")
    .select("*")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { orgId, title, description, type, fields, isRequired, dueDate, signaturesValidUntil } = body;

  const { data, error } = await supabase.from("forms").insert({
    org_id: orgId,
    title,
    description: description || null,
    type: type ?? "general",
    fields: fields ?? [],
    is_required: isRequired ?? false,
    due_date: dueDate || null,
    signatures_valid_until: signaturesValidUntil || null,
    share_token: crypto.randomUUID().replace(/-/g, "").slice(0, 24),
  }).select().single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (isRequired) await syncFormsRequiredCount(supabase, orgId);
  return NextResponse.json(data, { status: 201 });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { id, title, description, type, fields, isRequired, dueDate, signaturesValidUntil } = body;
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const updates: Record<string, unknown> = {};
  if (title !== undefined) updates.title = title;
  if (description !== undefined) updates.description = description || null;
  if (type !== undefined) updates.type = type;
  if (fields !== undefined) updates.fields = fields;
  if (isRequired !== undefined) updates.is_required = isRequired;
  if (dueDate !== undefined) updates.due_date = dueDate || null;
  if (signaturesValidUntil !== undefined) updates.signatures_valid_until = signaturesValidUntil || null;

  const { data: existing } = await supabase.from("forms").select("org_id, version").eq("id", id).single();
  const { data, error } = await supabase.from("forms").update(updates).eq("id", id).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (existing?.org_id && isRequired !== undefined) {
    await syncFormsRequiredCount(supabase, String(existing.org_id));
  }
  // People answered the earlier version. Their answers keep it; the officer decides whether they sign the new one.
  if (existing && data.version > existing.version) {
    const { count } = await supabase.from("form_responses").select("id", { count: "exact", head: true })
      .eq("form_id", id).lt("form_version", data.version).is("superseded_at", null).not("member_id", "is", null);
    return NextResponse.json({ ...data, signedEarlierVersion: count ?? 0 });
  }
  return NextResponse.json(data);
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const { data: existing } = await supabase.from("forms").select("org_id, is_required").eq("id", id).single();
  const { error } = await supabase.from("forms").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (existing?.org_id && existing.is_required) {
    await syncFormsRequiredCount(supabase, String(existing.org_id));
  }
  return NextResponse.json({ success: true });
}
