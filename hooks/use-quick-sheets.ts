"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChapterAudience } from "@/components/comms/message-chapter-sheet";

export interface QuickSheetAccess {
  canInvite: boolean;
  canPost: boolean;
  audience: ChapterAudience | null;
}

/**
 * Whether this chapter has the quick sheets for adding a member and messaging
 * the chapter (#280), and what the caller may do with them. Null while it
 * loads, when the switch is off, or when the check failed: the page then
 * keeps its usual forms.
 */
export function useQuickSheets(orgId: string | null | undefined) {
  const [access, setAccess] = useState<QuickSheetAccess | null>(null);
  /** "loading" while a recount runs, "failed" when the last recount didn't answer. */
  const [recount, setRecount] = useState<"idle" | "loading" | "failed">("idle");
  const current = useRef(orgId);
  current.current = orgId;
  // Only the newest recount may change what's shown, whichever answers last.
  const latestRequest = useRef(0);

  const load = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/members/quick-sheets?org_id=${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!res.ok) return null;
      return (await res.json()) as QuickSheetAccess;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    // Never show one chapter's people while another chapter loads.
    setAccess(null);
    setRecount("idle");
    if (!orgId) return;
    let stale = false;
    void load(orgId).then((next) => { if (!stale) setAccess(next); });
    return () => { stale = true; };
  }, [orgId, load]);

  /**
   * Count again, for the final number when a sheet opens and again just before
   * it posts. Keeps the last answer if this one fails, and says it failed, so
   * the sheet can offer Try again rather than post on an old count.
   */
  const refresh = useCallback(async (opts?: { quiet?: boolean }): Promise<QuickSheetAccess | null> => {
    if (!orgId) return null;
    const request = ++latestRequest.current;
    // A quiet check (just before posting) keeps the faces on screen while it runs.
    if (!opts?.quiet) setRecount("loading");
    const next = await load(orgId);
    if (current.current !== orgId) return null;
    if (request === latestRequest.current) {
      if (next) setAccess(next);
      setRecount(next ? "idle" : "failed");
    }
    return next;
  }, [orgId, load]);

  return { access, refresh, recount };
}
