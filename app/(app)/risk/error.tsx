"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function RiskError(props: RouteErrorProps) {
  return <RouteError {...props} title="Risk didn't load" />;
}
