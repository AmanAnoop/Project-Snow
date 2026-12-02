import { NextResponse } from "next/server";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { can, type Permission, type RoleName } from "@/lib/permissions";
import { isOrgSuspended } from "@/lib/platform-feature-flags";

/**
 * One place for what every organization-scoped API route needs:
 *   1. a signed-in user                          -> 401
 *   2. a valid body / query (zod)                -> 400 with field errors
 *   3. an active membership of the organization  -> 403
 *   4. the permission or role the route requires -> 403
 *   5. the organization is not suspended         -> 403
 * and a single error boundary                    -> 500 without internals.
 *
 * Usage:
 *   export const POST = orgRoute(
 *     { body: z.object({ orgId: uuid, body: z.string().min(1) }), permission: "send_mass_texts" },
 *     async ({ supabase, user, orgId, role, body }) => NextResponse.json(...),
 *   );
 *
 * The organization id is read from `orgId` in the body, or `org_id` / `orgId`
 * in the query string. Routes whose organization is implied by another id
 * (a campaign, a budget line) pass `resolveOrgId`.
 */

export const uuid = z.string().uuid();

export interface OrgRouteContext<TBody, TQuery> {
  request: Request;
  /** User-session client: every query through it is subject to RLS. */
  supabase: SupabaseClient;
  user: User;
  orgId: string;
  role: RoleName;
  body: TBody;
  query: TQuery;
}

export interface OrgRouteOptions<TBody extends z.ZodTypeAny, TQuery extends z.ZodTypeAny> {
  body?: TBody;
  query?: TQuery;
  /** Caller's role must grant this permission. */
  permission?: Permission;
  /** Caller's role must be one of these (use when no permission fits). */
  roles?: readonly RoleName[];
  /** For routes where the organization is derived from another id. */
  resolveOrgId?: (input: {
    supabase: SupabaseClient;
    body: z.infer<TBody>;
    query: z.infer<TQuery>;
  }) => Promise<string | null | undefined>;
}

export function jsonError(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

function fieldErrors(error: z.ZodError) {
  return error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));
}

export function orgRoute<
  TBody extends z.ZodTypeAny = z.ZodUndefined,
  TQuery extends z.ZodTypeAny = z.ZodUndefined,
>(
  options: OrgRouteOptions<TBody, TQuery>,
  handler: (ctx: OrgRouteContext<z.infer<TBody>, z.infer<TQuery>>) => Promise<Response>,
) {
  return async function route(request: Request): Promise<Response> {
    try {
      const supabase = (await createClient()) as SupabaseClient;
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return jsonError("Unauthorized", 401);

      const searchParams = new URL(request.url).searchParams;
      const rawQuery = Object.fromEntries(searchParams.entries());

      let query = undefined as z.infer<TQuery>;
      if (options.query) {
        const parsed = options.query.safeParse(rawQuery);
        if (!parsed.success) return jsonError("Invalid query", 400, { issues: fieldErrors(parsed.error) });
        query = parsed.data;
      }

      let rawBody: unknown = undefined;
      let body = undefined as z.infer<TBody>;
      if (options.body) {
        try {
          rawBody = await request.json();
        } catch {
          return jsonError("Request body must be JSON", 400);
        }
        const parsed = options.body.safeParse(rawBody);
        if (!parsed.success) return jsonError("Invalid request", 400, { issues: fieldErrors(parsed.error) });
        body = parsed.data;
      }

      const candidate = options.resolveOrgId
        ? await options.resolveOrgId({ supabase, body, query })
        : (rawBody as { orgId?: unknown } | undefined)?.orgId ?? rawQuery.org_id ?? rawQuery.orgId;
      const orgIdParsed = uuid.safeParse(candidate);
      if (!orgIdParsed.success) return jsonError("Organization not found", options.resolveOrgId ? 404 : 400);
      const orgId = orgIdParsed.data;

      const { data: membership } = await supabase
        .from("org_members")
        .select("role, status, organizations(settings)")
        .eq("org_id", orgId)
        .eq("user_id", user.id)
        .maybeSingle();

      const inactive = !membership || membership.status === "removed" || membership.status === "pending_invite";
      if (inactive) return jsonError("Forbidden", 403);

      const role = membership.role as RoleName;
      if (options.permission && !can(role, options.permission)) return jsonError("Forbidden", 403);
      if (options.roles && !options.roles.includes(role)) return jsonError("Forbidden", 403);

      const org = membership.organizations as { settings?: unknown } | { settings?: unknown }[] | null;
      const settings = Array.isArray(org) ? org[0]?.settings : org?.settings;
      if (isOrgSuspended(settings)) return jsonError("This organization is suspended", 403);

      return await handler({ request, supabase, user, orgId, role, body, query });
    } catch (err) {
      console.error("[api]", new URL(request.url).pathname, err);
      return jsonError("Something went wrong", 500);
    }
  };
}
