"use client";

import { Geist } from "next/font/google";
import { useEffect } from "react";
import { ErrorScreen } from "@/components/ui/error-screen";
import { DEFAULT_THEME, applyTheme, resolveTheme } from "@/lib/touse-theme";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });

/** The last resort, when the root layout itself crashes. It replaces the whole page. */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    applyTheme(resolveTheme(), false);
    console.error("[page]", error);
  }, [error]);
  return (
    <html lang="en" className={geist.variable} data-theme={DEFAULT_THEME} suppressHydrationWarning>
      <head>
        <title>Something went wrong · TouseOS</title>
      </head>
      <body>
        <main className="flex min-h-dvh items-center justify-center bg-bg">
          <ErrorScreen homeHref="/" reference={error.digest} onRetry={() => window.location.reload()} />
        </main>
      </body>
    </html>
  );
}
