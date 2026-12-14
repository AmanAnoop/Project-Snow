import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { AiCallError, aiErrorResponse, claudeComplete, isAnthropicReady } from "@/lib/anthropic";
import { buildAiOrgContext } from "@/lib/ai-org-context";
import { requirePlatformFeature } from "@/lib/platform-api-guard";
import { prepareAiInput } from "@/lib/ai-input";
import { reserveAiQuota } from "@/lib/ai-quota";

const SYSTEM_PROMPT = `You are TouseOS AI for campus organizations (Greek life, club sports, general clubs).
Help with dues reminders, event recaps, philanthropy reports, and budget explanations.
Never make final decisions on discipline, risk, medical, or recruitment acceptance.
Remind users to review and personalize generated content.`;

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

  let orgContext = "";
  if (orgId) {
    const { data: membership } = await supabase
      .from("org_members")
      .select("role")
      .eq("org_id", orgId)
      .eq("user_id", user.id)
      .neq("status", "removed")
      .maybeSingle();
    if (!membership) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    orgContext = await buildAiOrgContext(supabase, orgId);
  }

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
