"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function FormsError(props: RouteErrorProps) {
  return <RouteError {...props} title="Forms didn't load" />;
}
