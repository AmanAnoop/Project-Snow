import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import type { MessageParam } from "@anthropic-ai/sdk/resources/messages";
import { getPlatformSecret, ensurePlatformSecretsLoaded } from "@/lib/platform-secrets";
import { NextResponse } from "next/server";
import { AI_ERROR_MESSAGES, type AiErrorBody, type AiErrorCode } from "@/lib/ai-errors";
export { isAnthropicConfigured } from "@/lib/integrations";

/**
 * Model for every AI feature. Override with ANTHROPIC_MODEL. The previous
 * pinned dated model is no longer the current generation; requests to a
 * retired model fail and the old helpers hid that failure.
 */
export const ANTHROPIC_DEFAULT_MODEL = process.env.ANTHROPIC_MODEL?.trim() || "claude-opus-5-5";

/** Is a key available? Loads platform-stored secrets first (the sync check can run before they load). */
export async function isAnthropicReady(): Promise<boolean> {
  await ensurePlatformSecretsLoaded();
  return Boolean(await getPlatformSecret("ANTHROPIC_API_KEY"));
}

const STATUS: Record<AiErrorCode, number> = {
  ai_not_configured: 503,
  ai_quota: 429,
  ai_failed: 502,
  ai_bad_output: 502,
  ai_refused: 422,
};

/** The one JSON error shape AI endpoints return (see lib/ai-errors.ts). */
export function aiErrorResponse(code: AiErrorCode, hint?: string) {
  const body: AiErrorBody = { error: AI_ERROR_MESSAGES[code], code, ...(hint ? { hint } : {}) };
  return NextResponse.json(body, { status: STATUS[code] });
}

/** Thrown by claudeComplete so callers can return the right error code. */
export class AiCallError extends Error {
  constructor(public code: AiErrorCode, message?: string) {
    super(message ?? code);
  }
}

let client: Anthropic | null = null;
let clientKey: string | null = null;

/** Server-only Anthropic client. Never import in client components. */
export async function getAnthropicClient(): Promise<Anthropic | null> {
  await ensurePlatformSecretsLoaded();
  const key = await getPlatformSecret("ANTHROPIC_API_KEY");
  if (!key) return null;
  if (!client || clientKey !== key) {
    client = new Anthropic({ apiKey: key });
    clientKey = key;
  }
  return client;
}

export function textFromClaudeMessage(content: Anthropic.Message["content"]): string {
  return content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("")
    .trim();
}

/**
 * Text completion. Throws AiCallError (with a code) instead of returning
 * null, so a failure always reaches the person who pressed the button.
 */
export async function claudeComplete(opts: {
  system: string;
  messages: MessageParam[];
  maxTokens?: number;
}): Promise<string> {
  const anthropic = await getAnthropicClient();
  if (!anthropic) throw new AiCallError("ai_not_configured");

  let result: Anthropic.Message;
  try {
    result = await anthropic.messages.create({
      model: ANTHROPIC_DEFAULT_MODEL,
      // Room for adaptive thinking plus the answer.
      max_tokens: Math.max(opts.maxTokens ?? 0, 16000),
      system: opts.system,
      messages: opts.messages,
    });
  } catch (err) {
    console.error("[ai] request failed", err instanceof Anthropic.APIError ? `${err.status} ${err.message}` : err);
    throw new AiCallError("ai_failed");
  }
  if (result.stop_reason === "refusal") throw new AiCallError("ai_refused");
  const text = textFromClaudeMessage(result.content);
  if (!text) throw new AiCallError("ai_bad_output");
  return text;
}

type ClaudeImageMediaType = "image/jpeg" | "image/png" | "image/webp" | "image/gif";

/** Vision + text completion for form scan and similar flows. */
export async function claudeVisionComplete(opts: {
  system: string;
  userText: string;
  imageBase64: string;
  mediaType: ClaudeImageMediaType;
  maxTokens?: number;
}): Promise<string> {
  return claudeComplete({
    system: opts.system,
    maxTokens: opts.maxTokens ?? 4000,
    messages: [{
      role: "user",
      content: [
        {
          type: "image",
          source: { type: "base64", media_type: opts.mediaType, data: opts.imageBase64 },
        },
        { type: "text", text: opts.userText },
      ],
    }],
  });
}
