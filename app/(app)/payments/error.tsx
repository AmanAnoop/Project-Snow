"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function PaymentsError(props: RouteErrorProps) {
  return <RouteError {...props} title="Dues didn't load" />;
}
