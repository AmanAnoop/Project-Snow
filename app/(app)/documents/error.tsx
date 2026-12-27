"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function DocumentsError(props: RouteErrorProps) {
  return <RouteError {...props} title="Documents didn't load" />;
}
