"use client";

import { ErrorState } from "@/components/ui";

export default function DashboardError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState title="Could not load your dashboard" description="Check your connection and try again." onRetry={reset} />;
}
