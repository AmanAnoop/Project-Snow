"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function DashboardError(props: RouteErrorProps) {
  return <RouteError {...props} title="Home didn't load" />;
}
