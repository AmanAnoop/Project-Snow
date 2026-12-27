import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { dbError } from "@/lib/api/errors";
import { orgRoute, uuid } from "@/lib/api/org-route";

/**
 * The short thread on a reimbursement that needs info (#294, migration 304).
 * The database decides who reads it: the requester, and people who can see
 * chapter payments. Only the requester answers; an officer's question is
 * saved when they send the request back.
 */
export interface ThreadMessage {
  id: string;
  body: string;
  created_at: string;
  from_requester: boolean;
  mine: boolean;
  /** Null when the account is gone, or for a question from before the thread. */
  name: string | null;
}

/** The chapter comes from the request itself, which must be one the caller can see. */
const chapterOf = async (supabase: SupabaseClient, id: string) =>
  (await supabase.from("reimbursements").select("org_id").eq("id", id).maybeSingle()).data?.org_id as string | undefined;

export const GET = orgRoute(
  { query: z.object({ id: uuid }), resolveOrgId: ({ supabase, query }) => chapterOf(supabase, query.id) },
  async ({ supabase, user, query }) => {
    const { data, error } = await supabase
      .from("reimbursement_messages")
      .select("id, body, created_at, from_requester, author_id")
      .eq("reimbursement_id", query.id)
      .order("created_at", { ascending: true })
      .limit(200);
    if (error) return dbError(error, { where: "GET /api/reimbursements/messages", fallback: "Couldn't load the questions. Try again." });

    const authors = [...new Set((data ?? []).map((m) => m.author_id as string | null).filter((id): id is string => Boolean(id)))];
    const { data: people } = authors.length
      ? await supabase.from("profiles").select("id, full_name").in("id", authors)
      : { data: [] };
    const names = new Map((people ?? []).map((p) => [String(p.id), (p.full_name as string | null) ?? null]));
    const messages: ThreadMessage[] = (data ?? []).map((m) => ({
      id: String(m.id),
      body: String(m.body),
      created_at: String(m.created_at),
      from_requester: Boolean(m.from_requester),
      mine: m.author_id === user.id,
      name: m.author_id ? names.get(String(m.author_id)) ?? null : null,
    }));
    return NextResponse.json({ messages });
  },
);

export const POST = orgRoute(
  {
    body: z.object({
      id: uuid,
      message: z.string().trim().min(1).max(1000),
      /** The same on every try, so an answer sent again is saved once. */
      client_key: uuid,
    }),
    resolveOrgId: ({ supabase, body }) => chapterOf(supabase, body.id),
  },
  async ({ supabase, user, orgId, body }) => {
    const { data, error } = await supabase.rpc("reply_to_reimbursement", {
      p_id: body.id, p_body: body.message, p_client_key: body.client_key,
    });
    if (error) return dbError(error, { where: "POST /api/reimbursements/messages", fallback: "The answer wasn't sent. Try again." });
    const saved = data as { status: string; created: boolean; edited?: boolean };
    if (saved.edited) {
      return NextResponse.json({ error: "Your first answer was already sent. This one is still here: send it to add it.", alreadySent: true }, { status: 409 });
    }
    if (saved.created) {
      await supabase.from("audit_logs").insert({
        org_id: orgId, actor_id: user.id, action: "reimbursement_answered", resource_type: "reimbursements", resource_id: body.id, metadata: { status: saved.status },
      });
    }
    return NextResponse.json({ status: saved.status }, { status: saved.created ? 201 : 200 });
  },
);
