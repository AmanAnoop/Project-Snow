"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function EventsError(props: RouteErrorProps) {
  return <RouteError {...props} title="Events didn't load" />;
}
