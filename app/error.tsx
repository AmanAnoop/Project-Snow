"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect } from "react";
import { ErrorScreen } from "@/components/ui";

/** Public pages, and a crash in the signed-in layout itself. */
export default function RootError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  useEffect(() => { console.error("[page]", error); }, [error]);
  return (
    <main className="flex min-h-dvh items-center justify-center bg-bg">
      <ErrorScreen
        homeHref="/"
        reference={error.digest}
        onRetry={() => startTransition(() => { router.refresh(); reset(); })}
      />
    </main>
  );
}
