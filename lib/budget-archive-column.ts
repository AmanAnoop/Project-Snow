/** True when Supabase/PostgREST reports budgets.archived_at is missing (migration 029 not applied). */
export function isMissingBudgetArchiveColumn(error: { message?: string } | null | undefined): boolean {
  if (!error?.message) return false;
  const m = error.message.toLowerCase();
  return m.includes("archived_at") || m.includes("schema cache");
}
