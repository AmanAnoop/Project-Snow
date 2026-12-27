"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function NmeError(props: RouteErrorProps) {
  return <RouteError {...props} title="New members didn't load" />;
}
