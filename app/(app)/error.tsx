"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect } from "react";
import { ErrorScreen } from "@/components/ui";

/** Any signed-in page without its own error screen. The menu stays usable. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  useEffect(() => { console.error("[page]", error); }, [error]);
  return (
    <ErrorScreen
      homeHref="/home"
      reference={error.digest}
      // refresh() asks the server again; reset() alone would show the same failed page.
      onRetry={() => startTransition(() => { router.refresh(); reset(); })}
    />
  );
}
