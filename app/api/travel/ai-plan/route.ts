import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { AiCallError, aiErrorResponse, claudeComplete, isAnthropicReady } from "@/lib/anthropic";
import { requirePlatformFeature } from "@/lib/platform-api-guard";
import { reserveAiQuota } from "@/lib/ai-quota";
import { starterChecklist, tripTypesForProduct, type TravelProduct } from "@/lib/travel-config";

const SYSTEM = `You are a campus travel planner for Greek chapters and club sports teams.
Return ONLY valid JSON (no markdown fences) matching this schema:
{
  "tripName": string,
  "tripType": string,
  "destination": string,
  "departureLocation": string,
  "venueName": string,
  "startDate": "YYYY-MM-DD or empty",
  "endDate": "YYYY-MM-DD or empty",
  "estimatedAttendees": number,
  "itinerarySummary": string,
  "checklist": string[],
  "budgetLineItems": Array<{ "category": string, "label": string, "estimatedAmount": number }>,
  "perPersonEstimate": number,
  "tips": string[]
}
Use realistic USD estimates. Include transportation, lodging, food, and registration where relevant.
Never approve risky activities without noting officer review.`;

export async function POST(request: Request) {
  const blocked = await requirePlatformFeature("ai_assistant");
  if (blocked) return blocked;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const { orgId, prompt, product = "greek", attendeeCount } = body as {
    orgId?: string;
    prompt?: string;
    product?: TravelProduct;
    attendeeCount?: number;
  };

  if (!orgId || !prompt?.trim()) {
    return NextResponse.json({ error: "orgId and prompt required" }, { status: 400 });
  }
  if (prompt.length > 2000) {
    return NextResponse.json({ error: "Keep the trip description under 2000 characters." }, { status: 400 });
  }

  const { data: membership } = await supabase
    .from("org_members")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .neq("status", "removed")
    .maybeSingle();

  if (!membership) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  if (!(await isAnthropicReady())) return aiErrorResponse("ai_not_configured");
  if (!(await reserveAiQuota(user.id))) return aiErrorResponse("ai_quota");

  const tripTypes = tripTypesForProduct(product).map((t) => t.value).join(", ");
  const count = attendeeCount ?? 20;

  let raw: string;
  try {
    raw = await claudeComplete({
      system: SYSTEM,
      messages: [{
        role: "user",
        content: `Product: ${product}\nAttendees: ${count}\nValid trip types: ${tripTypes}\nDefault checklist for formal: ${starterChecklist(product, "formal").join("; ")}\n\nPlan request: ${prompt.trim()}`,
      }],
    });
  } catch (err) {
    return aiErrorResponse(err instanceof AiCallError ? err.code : "ai_failed");
  }

  const jsonStart = raw.indexOf("{");
  const jsonEnd = raw.lastIndexOf("}");
  if (jsonStart === -1 || jsonEnd === -1) return aiErrorResponse("ai_bad_output");
  try {
    const plan = JSON.parse(raw.slice(jsonStart, jsonEnd + 1));
    return NextResponse.json({ plan });
  } catch {
    return aiErrorResponse("ai_bad_output");
  }
}
