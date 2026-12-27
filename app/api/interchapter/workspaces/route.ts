import { NextResponse } from "next/server";
import { cantCheck, moduleOff } from "@/app/api/interchapter/module-off";
import { createClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/api/errors";
import { interchapterThreadId } from "@/lib/interchapter-thread";

/**
 * A workspace belongs to two chapters. One of them has to give the caller the
 * event job and have the module on; having each in a different chapter is not
 * enough.
 */
async function workspaceOff(supabase: Awaited<ReturnType<typeof createClient>>, orgIds: string[]) {
  const answers = await Promise.all(orgIds.map(async (orgId) => ({
    orgId,
    ...(await supabase.rpc("has_permission", { p_org_id: orgId, p_permission: "manage_events" })),
  })));
  const failed = answers.find((a) => a.error);
  if (failed) return cantCheck(failed.error);
  const mine = answers.filter((a) => a.data === true).map((a) => a.orgId);
  if (!mine.length) return NextResponse.json({ error: "You don't have permission to do this." }, { status: 403 });
  return moduleOff(mine, "interchapter");
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  const proposalId = searchParams.get("proposalId");

  if (id) {
    const { data, error } = await supabase.from("interchapter_workspaces").select("*").eq("id", id).single();
    if (error) return NextResponse.json({ error: error.message }, { status: 404 });
    const off = await workspaceOff(supabase, (data.org_ids as string[]) ?? []);
    if (off) return off;
    return NextResponse.json({ workspace: data });
  }

  if (proposalId) {
    const { data } = await supabase.from("interchapter_workspaces").select("*").eq("proposal_id", proposalId).maybeSingle();
    const off = data ? await workspaceOff(supabase, (data.org_ids as string[]) ?? []) : null;
    if (off) return off;
    return NextResponse.json({ workspace: data });
  }

  return NextResponse.json({ error: "id or proposalId required" }, { status: 400 });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { proposalId, title, orgIds } = await request.json();
  if (!proposalId || !orgIds?.length) {
    return NextResponse.json({ error: "proposalId and orgIds required" }, { status: 400 });
  }
  const { data: existing, error: existingError } = await supabase
    .from("interchapter_workspaces")
    .select("id, org_ids")
    .eq("proposal_id", proposalId)
    .maybeSingle();
  if (existingError) return cantCheck(existingError);

  // A workspace that exists is judged by its own chapters, not the ones sent.
  const off = await workspaceOff(supabase, (existing?.org_ids as string[] | undefined) ?? orgIds);
  if (off) return off;
  if (existing) return NextResponse.json({ workspace: { id: existing.id } });

  const { data, error } = await supabase.from("interchapter_workspaces").insert({
    proposal_id: proposalId,
    org_ids: orgIds,
    title: title ?? "Joint event workspace",
    status: "active",
  }).select().single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ workspace: data });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, chatMessage, task, taskToggle, budgetLine, guest, riskItem, sharedDocument, senderName } = await request.json();
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const { data: ws } = await supabase.from("interchapter_workspaces").select("*").eq("id", id).single();
  if (!ws) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const off = await workspaceOff(supabase, (ws.org_ids as string[]) ?? []);
  if (off) return off;

  const updates: Record<string, unknown> = {};

  if (chatMessage) {
    const messages = (ws.chat_messages as unknown[]) ?? [];
    const entry = {
      id: crypto.randomUUID(),
      sender: senderName ?? "Officer",
      body: chatMessage,
      created_at: new Date().toISOString(),
    };
    updates.chat_messages = [...messages, entry];

    // One message, from the writer's own chapter; both chapters' officers read it (migration 334).
    const orgIds = (ws.org_ids as string[]) ?? [];
    if (orgIds.length >= 2) {
      const [orgA, orgB] = orgIds;
      const { data: first, error: permissionError } = await supabase.rpc("has_permission", { p_org_id: orgA, p_permission: "manage_events" });
      if (permissionError) return cantCheck(permissionError);
      const [from, to] = first === true ? [orgA, orgB] : [orgB, orgA];
      const { error: sendError } = await supabase.from("messages").insert({
        org_id: from,
        sender_id: user.id,
        sender_name: senderName ?? "Officer",
        thread_id: interchapterThreadId(orgA, orgB),
        body: `[Workspace: ${ws.title}] ${chatMessage}`,
        recipient_org_id: to,
        audience: "interchapter",
      });
      if (sendError) return dbError(sendError, { where: "interchapter.workspaces.chat", fallback: "Your message wasn't sent. Try again." });
    }
  }
  if (task) {
    const tasks = (ws.shared_tasks as unknown[]) ?? [];
    updates.shared_tasks = [...tasks, { id: crypto.randomUUID(), ...task, done: false }];
  }
  if (taskToggle?.id !== undefined) {
    const tasks = ((ws.shared_tasks as Array<{ id: string; done?: boolean }>) ?? []).map((t) =>
      t.id === taskToggle.id ? { ...t, done: Boolean(taskToggle.done) } : t,
    );
    updates.shared_tasks = tasks;
  }
  if (budgetLine) {
    const budget = (ws.shared_budget as { line_items?: unknown[] }) ?? {};
    updates.shared_budget = {
      ...budget,
      line_items: [...(budget.line_items ?? []), budgetLine],
    };
  }
  if (guest) {
    const guests = (ws.guest_list as unknown[]) ?? [];
    updates.guest_list = [...guests, guest];
  }
  if (riskItem) {
    updates.risk_checklist = { ...(ws.risk_checklist as object ?? {}), ...riskItem };
  }
  if (sharedDocument) {
    const docs = (ws.shared_documents as unknown[]) ?? [];
    updates.shared_documents = [
      ...docs,
      {
        id: crypto.randomUUID(),
        title: String(sharedDocument.title ?? "Document"),
        url: String(sharedDocument.url ?? ""),
        uploaded_by: senderName ?? "Officer",
        created_at: new Date().toISOString(),
      },
    ];
  }

  const { data, error } = await supabase.from("interchapter_workspaces").update(updates).eq("id", id).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ workspace: data });
}
