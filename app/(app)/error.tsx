"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

/** Any signed-in page without its own error screen. The menu stays usable. */
export default function AppError({ error, reset }: RouteErrorProps) {
  return <RouteError error={error} reset={reset} />;
}
