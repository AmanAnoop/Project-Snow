"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function ReimbursementsError(props: RouteErrorProps) {
  return <RouteError {...props} title="Reimbursements didn't load" />;
}
