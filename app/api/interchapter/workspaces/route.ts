import { NextResponse } from "next/server";
import { cantCheck, moduleOff } from "@/app/api/interchapter/module-off";
import { createClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/api/errors";
import { withEntries } from "@/app/api/interchapter/workspaces/entries";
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

async function reply(supabase: Awaited<ReturnType<typeof createClient>>, workspace: Record<string, unknown>) {
  const { workspace: full, error } = await withEntries(supabase, workspace);
  if (error) return dbError(error, { where: "interchapter.workspaces.entries", fallback: "Couldn't load the workspace. Try again." });
  return NextResponse.json({ workspace: full });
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
    if (error) return NextResponse.json({ error: "We couldn't find that workspace." }, { status: 404 });
    const off = await workspaceOff(supabase, (data.org_ids as string[]) ?? []);
    if (off) return off;
    return reply(supabase, data);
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

  const { proposalId, title } = await request.json();
  if (!proposalId) return NextResponse.json({ error: "proposalId required" }, { status: 400 });

  // The two chapters come from the proposal, never from the browser.
  const { data: proposal, error: proposalError } = await supabase
    .from("interchapter_proposals")
    .select("proposing_org_id, target_org_id, status, event_name")
    .eq("id", proposalId)
    .maybeSingle();
  if (proposalError) return cantCheck(proposalError);
  if (!proposal) return NextResponse.json({ error: "We couldn't find that proposal." }, { status: 404 });
  const orgIds = [proposal.proposing_org_id as string, proposal.target_org_id as string];

  const off = await workspaceOff(supabase, orgIds);
  if (off) return off;

  const { data: existing, error: existingError } = await supabase
    .from("interchapter_workspaces")
    .select("id")
    .eq("proposal_id", proposalId)
    .maybeSingle();
  if (existingError) return cantCheck(existingError);
  if (existing) return NextResponse.json({ workspace: { id: existing.id } });

  if (proposal.status !== "accepted") {
    return NextResponse.json({ error: "A workspace opens once the proposal is accepted." }, { status: 409 });
  }

  const { data, error } = await supabase.from("interchapter_workspaces").insert({
    proposal_id: proposalId,
    org_ids: orgIds,
    title: title || proposal.event_name || "Joint event workspace",
    status: "active",
  }).select().single();

  if (error) return dbError(error, { where: "interchapter.workspaces.POST", fallback: "Couldn't open the workspace. Try again." });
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

  const failed = (error: { code?: string; message: string }) =>
    dbError(error, { where: "interchapter.workspaces.PATCH", fallback: "That wasn't saved. Try again." });
  // One row for each thing, so another person's change is never written over.
  const add = async (kind: string, data: Record<string, unknown>) =>
    (await supabase.from("interchapter_workspace_entries").insert({ workspace_id: id, kind, data })).error;

  const added: Array<[string, Record<string, unknown>]> = [];
  if (chatMessage) added.push(["message", { sender: senderName ?? "Officer", body: chatMessage }]);
  if (task) added.push(["task", { title: String(task.title ?? ""), ...(task.assignee ? { assignee: String(task.assignee) } : {}) }]);
  if (budgetLine) added.push(["budget_line", budgetLine]);
  if (guest) added.push(["guest", guest]);
  if (sharedDocument) {
    added.push(["document", {
      title: String(sharedDocument.title ?? "Document"),
      url: String(sharedDocument.url ?? ""),
      uploaded_by: senderName ?? "Officer",
    }]);
  }
  for (const [kind, data] of added) {
    const error = await add(kind, data);
    if (error) return failed(error);
  }

  if (taskToggle?.id !== undefined) {
    const { data: ticked, error } = await supabase.from("interchapter_workspace_entries")
      .update({ done: Boolean(taskToggle.done) })
      .eq("id", taskToggle.id).eq("workspace_id", id).eq("kind", "task").select("id");
    if (error) return failed(error);
    if (!ticked?.length) return NextResponse.json({ error: "We couldn't find that task." }, { status: 404 });
  }
  for (const [key, value] of Object.entries((riskItem ?? {}) as Record<string, unknown>)) {
    // Make the item if it is new, then set its tick.
    const made = await supabase.from("interchapter_workspace_entries")
      .upsert({ workspace_id: id, kind: "risk", key }, { onConflict: "workspace_id,kind,key", ignoreDuplicates: true });
    if (made.error) return failed(made.error);
    const { error } = await supabase.from("interchapter_workspace_entries")
      .update({ done: Boolean(value) }).eq("workspace_id", id).eq("kind", "risk").eq("key", key);
    if (error) return failed(error);
  }

  if (chatMessage) {
    // One message, from the writer's own chapter; both chapters' officers read it (migration 339).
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

  return reply(supabase, ws);
}
