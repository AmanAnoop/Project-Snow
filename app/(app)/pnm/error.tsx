"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function PnmError(props: RouteErrorProps) {
  return <RouteError {...props} title="Recruitment didn't load" />;
}
