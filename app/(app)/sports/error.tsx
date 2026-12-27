"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function SportsError(props: RouteErrorProps) {
  return <RouteError {...props} title="The team page didn't load" />;
}
