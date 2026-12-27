"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function TasksError(props: RouteErrorProps) {
  return <RouteError {...props} title="Tasks didn't load" />;
}
