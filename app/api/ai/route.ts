import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAnthropicClient, ANTHROPIC_DEFAULT_MODEL, isAnthropicConfigured } from "@/lib/anthropic";
import { buildAiOrgContext } from "@/lib/ai-org-context";
import { requirePlatformFeature } from "@/lib/platform-api-guard";
import { prepareAiInput } from "@/lib/ai-input";
import { AI_LIMIT_MESSAGE, reserveAiQuota } from "@/lib/ai-quota";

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

  if (!isAnthropicConfigured()) {
    return NextResponse.json({
      response:
        "AI assistant requires ANTHROPIC_API_KEY on the server. Add it to .env.local to enable dues reminders, event recaps, philanthropy reports, and budget explanations.",
    });
  }

  const client = await getAnthropicClient();
  if (!client) {
    return NextResponse.json({ error: "AI not configured" }, { status: 503 });
  }

  // Counted in the database, so the limit holds across server instances.
  if (!(await reserveAiQuota(user.id))) {
    return NextResponse.json({ error: AI_LIMIT_MESSAGE }, { status: 429 });
  }

  try {
    const result = await client.messages.create({
      model: ANTHROPIC_DEFAULT_MODEL,
      max_tokens: 1500,
      system: SYSTEM_PROMPT + orgContext,
      messages: input.turns,
    });

    const block = result.content.find((b) => b.type === "text");
    const response = block && block.type === "text" ? block.text : "No response generated.";

    return NextResponse.json({ response });
  } catch (err: unknown) {
    console.error("[ai] request failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "The assistant could not answer right now. Try again." }, { status: 502 });
  }
}
