/** Error codes every AI endpoint returns, so the UI can say what went wrong. */
export type AiErrorCode =
  | "ai_not_configured"
  | "ai_quota"
  | "ai_failed"
  | "ai_bad_output"
  | "ai_refused";

export interface AiErrorBody {
  error: string;
  code: AiErrorCode;
  hint?: string;
}

export const AI_ERROR_MESSAGES: Record<AiErrorCode, string> = {
  ai_not_configured: "AI isn't set up for this workspace yet. An admin can add the Anthropic key under Platform admin → API keys.",
  ai_quota: "You've reached today's AI limit. Try again tomorrow.",
  ai_failed: "The AI service didn't respond. Try again in a minute.",
  ai_bad_output: "The AI answer couldn't be read. Try rephrasing and run it again.",
  ai_refused: "The AI declined this request. Try rephrasing it.",
};

/** Message to show for a failed AI response body. */
export function aiErrorMessage(body: Partial<AiErrorBody> | null | undefined, fallback = AI_ERROR_MESSAGES.ai_failed): string {
  if (body?.code && body.code in AI_ERROR_MESSAGES) return AI_ERROR_MESSAGES[body.code];
  return body?.error || fallback;
}
