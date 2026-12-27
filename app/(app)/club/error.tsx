"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function ClubError(props: RouteErrorProps) {
  return <RouteError {...props} title="The club page didn't load" />;
}
