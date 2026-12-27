import type { Instrumentation } from "next";

/** Everything a page or route didn't catch itself. Next calls this once for each. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  // The import has to be inside this check. Next also builds this file for its edge runtime, and leaves the block out there.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { reportServerError } = await import("@/lib/observability/server-errors");
    // The route's own pattern, such as /pay/[token], never the address someone opened.
    await reportServerError(`${request.method} ${context.routePath}`, error, { fixed: true });
  }
};
