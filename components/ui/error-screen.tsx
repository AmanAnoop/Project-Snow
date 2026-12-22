import { Button } from "./button";

interface ErrorScreenProps {
  title?: string;
  description?: string;
  onRetry: () => void;
  /** Where "Go home" leads. */
  homeHref: string;
  /** Next's code for the crash, which matches the server log. */
  reference?: string;
}

/** Shown in place of a page that crashed. */
export function ErrorScreen({
  title = "This page didn't load",
  description = "Something went wrong on our side. Try again, or go home and come back later.",
  onRetry,
  homeHref,
  reference,
}: ErrorScreenProps) {
  return (
    <div role="alert" className="mx-auto flex min-h-[50dvh] w-full max-w-md flex-col items-center justify-center px-4 py-10 text-center">
      <h1 className="text-xl font-semibold tracking-tight text-foreground">{title}</h1>
      <p className="mt-2 text-sm text-muted">{description}</p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <Button type="button" size="lg" onClick={onRetry}>Try again</Button>
        <Button asChild size="lg" variant="secondary">
          {/* A full page load, so nothing from the crashed page is kept. */}
          <a href={homeHref} className="no-underline">Go home</a>
        </Button>
      </div>
      {reference && <p className="mt-6 text-xs text-tertiary">If you ask for help, mention code {reference}.</p>}
    </div>
  );
}
