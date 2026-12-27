import { NextResponse } from "next/server";
import { z } from "zod";
import { dbError } from "@/lib/api/errors";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { createPrivateFileLink, privateFilePath } from "@/lib/supabase/private-files";

/** Opens a file attached to a task: a link that works for ten minutes, for people who can see the task. */
export const GET = orgRoute(
  { query: z.object({ org_id: uuid, task_id: uuid, file: z.string().min(1).max(2000) }) },
  async ({ supabase, orgId, query }) => {
    const { data: task, error } = await supabase.from("tasks").select("attachment_urls")
      .eq("id", query.task_id).eq("org_id", orgId).maybeSingle();
    if (error) return dbError(error, { where: "tasks.file" });
    const wanted = privateFilePath("documents", query.file);
    const attached = ((task?.attachment_urls ?? []) as string[]).some((stored) => wanted !== null && privateFilePath("documents", stored) === wanted);
    if (!attached) return jsonError("We couldn't find that file.", 404);
    const link = await createPrivateFileLink(supabase, { bucket: "documents", stored: wanted, owner: { orgId }, canView: true });
    if (!link.ok) return jsonError(link.error, link.status);
    return NextResponse.redirect(link.url, { headers: { "Cache-Control": "no-store" } });
  },
);
