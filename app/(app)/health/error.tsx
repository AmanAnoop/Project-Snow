"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function HealthError(props: RouteErrorProps) {
  return <RouteError {...props} title="The health score didn't load" />;
}
