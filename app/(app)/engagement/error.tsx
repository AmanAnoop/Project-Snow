"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function EngagementError(props: RouteErrorProps) {
  return <RouteError {...props} title="Engagement didn't load" />;
}
