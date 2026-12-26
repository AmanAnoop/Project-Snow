import { Skeleton } from "@/components/ui";

/** Shaped like the feed: one narrow column of cards. */
export default function FeedLoading() {
  return (
    <div role="status" aria-busy="true" className="mx-auto flex max-w-xl flex-col gap-6">
      <span className="sr-only">Loading</span>
      <Skeleton style={{ height: 32, width: 200, margin: "0 auto", borderRadius: 999 }} />
      {[120, 160, 120].map((height, i) => <Skeleton key={i} style={{ height, borderRadius: "var(--radius-card)" }} />)}
    </div>
  );
}
