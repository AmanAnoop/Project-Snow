"use client";

import { useEffect, useState, type ReactNode } from "react";

/** Whether AI is on for this chapter; null until known. */
export function useAiOn(orgId: string | null | undefined): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let current = true;
    setOn(null);
    if (!orgId) return;
    void fetch(`/api/ai?org_id=${encodeURIComponent(orgId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => { if (current) setOn(body?.on === true); })
      .catch(() => { if (current) setOn(false); });
    return () => { current = false; };
  }, [orgId]);
  return on;
}

/** Shows AI controls only where AI is on for this chapter, so there is no button that can only fail. */
export function AiOnly({ orgId, children, off = null }: { orgId: string | null | undefined; children: ReactNode; off?: ReactNode }) {
  const on = useAiOn(orgId);
  if (on === null) return null;
  return <>{on ? children : off}</>;
}
