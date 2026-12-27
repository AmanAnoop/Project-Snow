"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function GovernanceError(props: RouteErrorProps) {
  return <RouteError {...props} title="Governance didn't load" />;
}
