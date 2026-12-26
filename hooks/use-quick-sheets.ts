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
  const current = useRef(orgId);
  current.current = orgId;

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
    if (!orgId) return;
    let stale = false;
    void load(orgId).then((next) => { if (!stale) setAccess(next); });
    return () => { stale = true; };
  }, [orgId, load]);

  /** Count again, for the final number when a sheet opens. Keeps the last answer if this one fails. */
  const refresh = useCallback(async () => {
    if (!orgId) return;
    const next = await load(orgId);
    if (next && current.current === orgId) setAccess(next);
  }, [orgId, load]);

  return { access, refresh };
}
