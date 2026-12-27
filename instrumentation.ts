import type { Instrumentation } from "next";

/** Everything a page or route didn't catch itself. Next calls this once for each. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportServerError } = await import("@/lib/observability/server-errors");
  // The route's own pattern, such as /pay/[token], never the address someone opened.
  await reportServerError(`${request.method} ${context.routePath}`, error);
};
