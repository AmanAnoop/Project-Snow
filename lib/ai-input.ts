/** Size limits on what a person can send to the AI assistant. Pure, so it can be tested. */

export const AI_MAX_MESSAGES = 20;
export const AI_MAX_INPUT_CHARS = 8000;

export type AiTurn = { role: "user" | "assistant"; content: string };

export type AiInputResult =
  | { ok: true; turns: AiTurn[] }
  | { ok: false; error: string };

/**
 * Validates the conversation sent by the browser.
 * Only "user" and "assistant" text turns are accepted; anything else (for
 * example a "system" turn) is rejected. Older turns are dropped to fit.
 */
export function prepareAiInput(messages: unknown, task?: unknown): AiInputResult {
  let turns: AiTurn[] = [];
  if (Array.isArray(messages) && messages.length > 0) {
    for (const m of messages) {
      const role = (m as { role?: unknown } | null)?.role;
      const content = (m as { content?: unknown } | null)?.content;
      if ((role !== "user" && role !== "assistant") || typeof content !== "string") {
        return { ok: false, error: "Messages must be text from you or the assistant." };
      }
      if (content.trim()) turns.push({ role, content });
    }
  } else if (typeof task === "string" && task.trim()) {
    turns = [{ role: "user", content: task }];
  }
  if (turns.length === 0 || turns[turns.length - 1].role !== "user") {
    return { ok: false, error: "Type a message first." };
  }
  if (turns[turns.length - 1].content.length > AI_MAX_INPUT_CHARS) {
    return { ok: false, error: `That message is too long (limit ${AI_MAX_INPUT_CHARS} characters).` };
  }
  // A long conversation keeps only its most recent turns, within both limits.
  turns = turns.slice(-AI_MAX_MESSAGES);
  let total = turns.reduce((n, t) => n + t.content.length, 0);
  while (turns.length > 1 && (total > AI_MAX_INPUT_CHARS || turns[0].role !== "user")) {
    total -= turns[0].content.length;
    turns = turns.slice(1);
  }
  return { ok: true, turns };
}

/** Requests one person may make per day (AI_DAILY_LIMIT_PER_USER, default 50). */
export function aiDailyLimit(): number {
  const n = Number(process.env.AI_DAILY_LIMIT_PER_USER);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 50;
}
