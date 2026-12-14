/** NME module content kinds for completion validation. */

export type NmeContentKind = "reading" | "video" | "quiz";

export function inferNmeContentKind(
  quizQuestions: unknown[] | null | undefined,
  content: string | null | undefined,
  contentKind?: string | null,
): NmeContentKind {
  if (contentKind === "video" || contentKind === "reading" || contentKind === "quiz") {
    return contentKind;
  }
  if ((quizQuestions?.length ?? 0) > 0) return "quiz";
  const c = (content ?? "").toLowerCase();
  if (/\.(mp4|webm|mov)(\?|$)/i.test(c) || /youtube\.com|youtu\.be|vimeo\.com/.test(c)) {
    return "video";
  }
  return "reading";
}

/**
 * New member education progress. One definition everywhere (NME page,
 * profile banner, Home to-dos, reports): required modules only.
 */
export function nmeProgress(
  modules: Array<{ id: string; is_required: boolean }>,
  completedIds: Iterable<string>,
): { done: number; total: number; percent: number | null; label: string } {
  const completed = new Set(completedIds);
  const required = modules.filter((m) => m.is_required);
  const done = required.filter((m) => completed.has(m.id)).length;
  const total = required.length;
  const percent = total > 0 ? Math.round((done / total) * 100) : null;
  return { done, total, percent, label: `${done} of ${total} required modules` };
}
