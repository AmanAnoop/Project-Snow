"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function FinanceError(props: RouteErrorProps) {
  return <RouteError {...props} title="Finance didn't load" />;
}
