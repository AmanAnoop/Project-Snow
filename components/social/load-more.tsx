"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui";

/** Loads the next page when it comes near the screen. The button does the same by hand, and is how to try again. */
export function LoadMore({ hasMore, loading, failed, onMore }: { hasMore: boolean; loading: boolean; failed: boolean; onMore: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const more = useRef(onMore);
  useEffect(() => { more.current = onMore; });

  useEffect(() => {
    const spot = ref.current;
    if (!spot || !hasMore || loading || failed || typeof IntersectionObserver === "undefined") return;
    const watcher = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) more.current(); }, { rootMargin: "600px" });
    watcher.observe(spot);
    return () => watcher.disconnect();
  }, [hasMore, loading, failed]);

  if (!hasMore && !failed) return null;
  return (
    <div ref={ref} className="flex flex-col items-center gap-2 py-4">
      {failed && <p role="alert" className="text-sm">Couldn&apos;t load these photos.</p>}
      <Button variant="secondary" loading={loading} onClick={onMore}>{failed ? "Try again" : "Show more photos"}</Button>
    </div>
  );
}
