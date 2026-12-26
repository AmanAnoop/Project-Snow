"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function ReportsError(props: RouteErrorProps) {
  return <RouteError {...props} title="Reports didn't load" />;
}
