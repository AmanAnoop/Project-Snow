"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect } from "react";
import { ErrorScreen } from "./error-screen";

export interface RouteErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
  /** "Reports didn't load" */
  title?: string;
  description?: string;
  homeHref?: string;
}

/**
 * The whole of an `error.tsx` file:
 *
 *   "use client";
 *   import { RouteError, type RouteErrorProps } from "@/components/ui";
 *   export default function ReportsError(props: RouteErrorProps) {
 *     return <RouteError {...props} title="Reports didn't load" />;
 *   }
 */
export function RouteError({ error, reset, title, description, homeHref = "/home" }: RouteErrorProps) {
  const router = useRouter();
  useEffect(() => { console.error("[page]", error); }, [error]);
  return (
    <ErrorScreen
      title={title}
      description={description}
      homeHref={homeHref}
      reference={error.digest}
      // refresh() asks the server again; reset() alone would show the same failed page.
      onRetry={() => startTransition(() => { router.refresh(); reset(); })}
    />
  );
}
