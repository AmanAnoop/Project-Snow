"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function FeedError(props: RouteErrorProps) {
  return <RouteError {...props} title="The feed didn't load" />;
}
