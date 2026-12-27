import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { AiCallError, aiErrorResponse, claudeComplete, isAnthropicReady } from "@/lib/anthropic";
import { buildAiOrgContext } from "@/lib/ai-org-context";
import { requirePlatformFeature } from "@/lib/platform-api-guard";
import { prepareAiInput } from "@/lib/ai-input";
import { reserveAiQuota } from "@/lib/ai-quota";
import { aiRefused } from "@/lib/ai-gate";

const SYSTEM_PROMPT = `You are TouseOS AI for campus organizations (Greek life, club sports, general clubs).
Help with dues reminders, event recaps, philanthropy reports, and budget explanations.
You only write drafts for a person to check. You cannot save, send, approve or change anything.
Never make final decisions on discipline, risk, medical, or recruitment acceptance.
Remind users to review and personalize generated content.`;

/** Whether to show AI buttons for this chapter. */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const refused = (await requirePlatformFeature("ai_assistant")) ?? (await aiRefused(supabase, user.id, new URL(request.url).searchParams.get("org_id")));
  // Off is an answer, not a failure; anything else is passed on.
  if (refused && refused.status !== 403) return refused;
  return NextResponse.json({ on: !refused });
}

export async function POST(request: Request) {
  const blocked = await requirePlatformFeature("ai_assistant");
  if (blocked) return blocked;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const orgId = typeof body.orgId === "string" ? body.orgId : undefined;

  const input = prepareAiInput(body.messages, body.task);
  if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });

  const refused = await aiRefused(supabase, user.id, orgId);
  if (refused) return refused;
  const orgContext = await buildAiOrgContext(supabase, orgId!);

  if (!(await isAnthropicReady())) return aiErrorResponse("ai_not_configured");

  // Counted in the database, so the limit holds across server instances.
  if (!(await reserveAiQuota(user.id))) return aiErrorResponse("ai_quota");

  try {
    const response = await claudeComplete({
      system: SYSTEM_PROMPT + orgContext,
      messages: input.turns,
    });
    return NextResponse.json({ response });
  } catch (err: unknown) {
    return aiErrorResponse(err instanceof AiCallError ? err.code : "ai_failed");
  }
}
