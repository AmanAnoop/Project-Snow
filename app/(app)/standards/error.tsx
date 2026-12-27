"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function StandardsError(props: RouteErrorProps) {
  return <RouteError {...props} title="Standards didn't load" />;
}
