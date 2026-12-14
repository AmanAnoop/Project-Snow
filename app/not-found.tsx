import Link from "next/link";

export const metadata = { title: "Page not found · TouseOS" };

/** Branded 404 for any route that doesn't exist. */
export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-bg px-6">
      <div className="w-full max-w-md text-center">
        <Link href="/" className="inline-flex items-center gap-2.5 text-foreground no-underline">
          <span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-control bg-ink text-sm font-semibold text-ink-foreground">
            T
          </span>
          <span className="text-base font-semibold tracking-tight">TouseOS</span>
        </Link>
        <p className="mt-10 text-sm font-medium text-muted-foreground">404</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">We couldn&apos;t find that page</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          The link may be old, or the page may have moved. Check the address, or head back to your dashboard.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/dashboard"
            className="inline-flex h-10 items-center rounded-control bg-ink px-4 text-sm font-medium text-ink-foreground no-underline"
          >
            Go to dashboard
          </Link>
          <Link
            href="/"
            className="inline-flex h-10 items-center rounded-control border border-border px-4 text-sm font-medium text-foreground no-underline"
          >
            Home page
          </Link>
        </div>
      </div>
    </main>
  );
}
