"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function RosterError(props: RouteErrorProps) {
  return <RouteError {...props} title="The roster didn't load" />;
}
