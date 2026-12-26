"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

/** Public pages, and a crash in the signed-in layout itself. */
export default function RootError({ error, reset }: RouteErrorProps) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-bg">
      <RouteError error={error} reset={reset} homeHref="/" />
    </main>
  );
}
