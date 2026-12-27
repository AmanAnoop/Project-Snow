"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function BudgetError(props: RouteErrorProps) {
  return <RouteError {...props} title="The budget didn't load" />;
}
