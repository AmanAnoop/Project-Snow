"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function AlumniError(props: RouteErrorProps) {
  return <RouteError {...props} title="Alumni didn't load" />;
}
