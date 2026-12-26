import { NextResponse } from "next/server";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { z } from "zod";
import { dbError, logError } from "@/lib/api/errors";
import { requirePermission } from "@/lib/api-org-role";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import type { Permission, RoleName } from "@/lib/permissions";
import { flagsFromEnv, isOrgSuspended, mergeFeatureFlags, resolveOrgFeatureFlags, type ReleaseSwitch } from "@/lib/platform-feature-flags";
import { limitPublicRequest } from "@/lib/rate-limit";

/**
 * One place for what every API route needs. Pick one of three:
 *
 *   orgRoute     something inside an organization (almost every route)
 *   userRoute    signed in, but no organization (account, onboarding)
 *   publicRoute  no sign-in (a public form, a donation page)
 *
 * Each checks the input with zod and has a single error boundary. `orgRoute`
 * checks, in this order:
 *   1. a signed-in user                            -> 401
 *   2. valid address ids, query, body or form      -> 404 / 400 with field errors
 *   3. a membership that is not removed, only
 *      invited, or suspended                       -> 403
 *   4. `permission`, `roles` and `authorize`       -> 403 (all that are given must pass;
 *      503 when the permission can't be looked up)
 *   5. the organization is not suspended           -> 403
 *   6. `feature`: the switch is on for this chapter -> 403
 *
 * MOVING A ROUTE OVER
 *
 *   // app/api/tasks/route.ts
 *   export const POST = orgRoute(
 *     {
 *       body: z.object({ orgId: uuid, title: z.string().trim().min(1).max(200) }),
 *       permission: "manage_tasks",
 *     },
 *     async ({ supabase, user, orgId, body }) => {
 *       const { data, error } = await supabase
 *         .from("tasks").insert({ org_id: orgId, title: body.title, created_by: user.id }).select("id").single();
 *       if (error) throw error;             // logged; the person gets a plain sentence
 *       return NextResponse.json(data);
 *     },
 *   );
 *
 * Which organization: `orgId` in the body or form, or `org_id` / `orgId` in
 * the query. When another id decides it (a trip, a budget line), pass
 * `resolveOrgId` and look it up there. Never trust an `orgId` sent next to
 * such an id: they may not belong together.
 *
 *   // app/api/trips/[tripId]/route.ts
 *   export const PATCH = orgRoute(
 *     {
 *       params: z.object({ tripId: uuid }),
 *       body: z.object({ name: z.string().trim().min(1).max(120) }),
 *       resolveOrgId: async ({ supabase, params }) =>
 *         (await supabase.from("greek_travel_trips").select("org_id").eq("id", params.tripId).maybeSingle()).data?.org_id,
 *     },
 *     async ({ params, body }) => ...
 *   );
 *
 * Uploads: use `form` instead of `body`. A field sent more than once arrives
 * as a list. `form: z.object({ orgId: uuid, file: z.instanceof(File) })`
 *
 * `permission` counts the person's role and the seats they hold now. `roles`
 * looks at the role alone, so a seat never satisfies it.
 *
 * Access that depends on more than that (the record's owner, one event):
 * `authorize` gets everything below and must return exactly `true`. A string
 * refuses with that sentence. Anything else refuses.
 *
 * Give every list in a schema a `.max(...)`, so nobody can send a huge one.
 * Signed webhooks and scheduled jobs check their own signature or secret and
 * do not use these.
 */

export const uuid = z.string().uuid();

const SIGNED_OUT = "Your session has ended. Sign in again.";
const NOT_ALLOWED = "You don't have permission to do this.";
const SUSPENDED_MEMBER = "Your membership is suspended. Ask a chapter officer for help.";
const BAD_INPUT = "Some of the information is missing or not valid. Check it and try again.";
const FEATURE_OFF = "This feature isn't turned on for your chapter.";
const NOT_FOUND = "We couldn't find that.";

type AnyZod = z.ZodTypeAny;
type None = z.ZodUndefined;

interface InputSchemas<TBody extends AnyZod, TQuery extends AnyZod, TParams extends AnyZod, TForm extends AnyZod> {
  /** JSON body. */
  body?: TBody;
  query?: TQuery;
  /** Ids in the address, such as `[tripId]`. A bad one answers 404. */
  params?: TParams;
  /** Upload form. Use instead of `body`. */
  form?: TForm;
}

interface Input<TBody, TQuery, TParams, TForm> {
  body: TBody;
  query: TQuery;
  params: TParams;
  form: TForm;
}

export interface OrgRouteContext<TBody, TQuery, TParams = undefined, TForm = undefined>
  extends Input<TBody, TQuery, TParams, TForm> {
  request: Request;
  /** User-session client: every query through it is subject to RLS. */
  supabase: SupabaseClient;
  user: User;
  orgId: string;
  role: RoleName;
}

export interface OrgRouteOptions<
  TBody extends AnyZod,
  TQuery extends AnyZod,
  TParams extends AnyZod = None,
  TForm extends AnyZod = None,
> extends InputSchemas<TBody, TQuery, TParams, TForm> {
  /** Caller's role or a seat they hold now must grant this permission. */
  permission?: Permission;
  /** Caller's role must be one of these (use when no permission fits). */
  roles?: readonly RoleName[];
  /**
   * A planned feature: refused unless its switch is on for the platform and for
   * the chapter the request is about (`native_app` has no chapter switch).
   */
  feature?: ReleaseSwitch;
  /** Any other access rule. Only `true` allows; a string refuses with that sentence. */
  authorize?: (
    ctx: OrgRouteContext<z.infer<TBody>, z.infer<TQuery>, z.infer<TParams>, z.infer<TForm>>,
  ) => boolean | string | Promise<boolean | string>;
  /** For routes where the organization is derived from another id. */
  resolveOrgId?: (
    input: Input<z.infer<TBody>, z.infer<TQuery>, z.infer<TParams>, z.infer<TForm>> & { supabase: SupabaseClient },
  ) => Promise<string | null | undefined>;
}

/** Next passes this to routes with an id in their folder name. */
export interface RouteArgs {
  params: Promise<Record<string, string | string[] | undefined>>;
}

export function jsonError(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

function invalid(error: z.ZodError) {
  const issues = error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));
  return jsonError(BAD_INPUT, 400, { issues });
}

function formToObject(data: FormData): Record<string, unknown> {
  const entries = [...new Set(data.keys())].map((key) => {
    const values = data.getAll(key);
    return [key, values.length > 1 ? values : values[0]] as const;
  });
  return Object.fromEntries(entries);
}

type Parsed<T> = { ok: true; input: T; orgIdFromRequest: unknown } | { ok: false; response: Response };

async function readInput<TBody extends AnyZod, TQuery extends AnyZod, TParams extends AnyZod, TForm extends AnyZod>(
  request: Request,
  args: RouteArgs | undefined,
  schemas: InputSchemas<TBody, TQuery, TParams, TForm>,
): Promise<Parsed<Input<z.infer<TBody>, z.infer<TQuery>, z.infer<TParams>, z.infer<TForm>>>> {
  const refuse = (response: Response) => ({ ok: false as const, response });
  const input = {} as Input<z.infer<TBody>, z.infer<TQuery>, z.infer<TParams>, z.infer<TForm>>;

  if (schemas.params) {
    const parsed = schemas.params.safeParse((await args?.params) ?? {});
    if (!parsed.success) return refuse(jsonError(NOT_FOUND, 404));
    input.params = parsed.data;
  }

  const rawQuery = Object.fromEntries(new URL(request.url).searchParams.entries());
  if (schemas.query) {
    const parsed = schemas.query.safeParse(rawQuery);
    if (!parsed.success) return refuse(invalid(parsed.error));
    input.query = parsed.data;
  }

  let raw: unknown;
  if (schemas.body) {
    try {
      raw = await request.json();
    } catch {
      return refuse(jsonError(BAD_INPUT, 400));
    }
    const parsed = schemas.body.safeParse(raw);
    if (!parsed.success) return refuse(invalid(parsed.error));
    input.body = parsed.data;
  } else if (schemas.form) {
    try {
      raw = formToObject(await request.formData());
    } catch {
      return refuse(jsonError(BAD_INPUT, 400));
    }
    const parsed = schemas.form.safeParse(raw);
    if (!parsed.success) return refuse(invalid(parsed.error));
    input.form = parsed.data;
  }

  const orgIdFromRequest = (raw as { orgId?: unknown } | null | undefined)?.orgId ?? rawQuery.org_id ?? rawQuery.orgId;
  return { ok: true, input, orgIdFromRequest };
}

/** The stored switches, or null when they can't be read, so a failed read never opens a feature. */
async function readPlatformSwitches(): Promise<Record<string, boolean> | null> {
  const service = (await createServiceClient()) as SupabaseClient;
  const { data, error } = await service.from("platform_settings").select("value").eq("key", "feature_flags").maybeSingle();
  if (error) {
    logError("orgRoute.feature", error);
    return null;
  }
  const value = data?.value;
  return value && typeof value === "object" ? mergeFeatureFlags(value as Record<string, boolean>) : flagsFromEnv();
}

/** Wraps a route so a thrown error is logged and answered in plain words. */
function guarded(run: (request: Request, args?: RouteArgs) => Promise<Response>) {
  // Next refuses a route whose second argument may be undefined, and callers
  // may leave it out, so it is untyped here; the `params` schema checks it.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return async function route(request: Request, args?: any): Promise<Response> {
    try {
      return await run(request, args as RouteArgs | undefined);
    } catch (err) {
      return dbError(err, { where: `${request.method} ${new URL(request.url).pathname}` });
    }
  };
}

export function orgRoute<
  TBody extends AnyZod = None,
  TQuery extends AnyZod = None,
  TParams extends AnyZod = None,
  TForm extends AnyZod = None,
>(
  options: OrgRouteOptions<TBody, TQuery, TParams, TForm>,
  handler: (
    ctx: OrgRouteContext<z.infer<TBody>, z.infer<TQuery>, z.infer<TParams>, z.infer<TForm>>,
  ) => Promise<Response>,
) {
  return guarded(async (request, args) => {
    const supabase = (await createClient()) as SupabaseClient;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return jsonError(SIGNED_OUT, 401);

    const parsed = await readInput(request, args, options);
    if (!parsed.ok) return parsed.response;
    const { input } = parsed;

    const candidate = options.resolveOrgId
      ? await options.resolveOrgId({ supabase, ...input })
      : parsed.orgIdFromRequest;
    const orgIdParsed = uuid.safeParse(candidate);
    if (!orgIdParsed.success) return jsonError(NOT_FOUND, options.resolveOrgId ? 404 : 400);
    const orgId = orgIdParsed.data;

    const { data: membership, error } = await supabase
      .from("org_members")
      .select("role, status, organizations(settings)")
      .eq("org_id", orgId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) throw error;

    const inactive = !membership || membership.status === "removed" || membership.status === "pending_invite";
    if (inactive) return jsonError(NOT_ALLOWED, 403);

    if (membership.status === "suspended") return jsonError(SUSPENDED_MEMBER, 403);

    const role = membership.role as RoleName;
    if (options.permission) {
      const denied = await requirePermission(supabase, orgId, options.permission);
      if (denied) return denied;
    }
    if (options.roles && !options.roles.includes(role)) return jsonError(NOT_ALLOWED, 403);

    const org = membership.organizations as { settings?: unknown } | { settings?: unknown }[] | null;
    const settings = Array.isArray(org) ? org[0]?.settings : org?.settings;
    if (isOrgSuspended(settings)) return jsonError("This organization is suspended", 403);

    if (options.feature) {
      const platform = await readPlatformSwitches();
      if (!platform) return jsonError("Couldn't check this feature. Try again.", 503);
      if (resolveOrgFeatureFlags(platform, [settings])[options.feature] !== true) return jsonError(FEATURE_OFF, 403);
    }

    const ctx = { request, supabase, user, orgId, role, ...input };
    if (options.authorize) {
      const answer = await options.authorize(ctx);
      if (answer !== true) return jsonError(typeof answer === "string" && answer ? answer : NOT_ALLOWED, 403);
    }
    return handler(ctx);
  });
}

/** Signed in, no organization. The handler must limit every query to `user.id`. */
export function userRoute<
  TBody extends AnyZod = None,
  TQuery extends AnyZod = None,
  TParams extends AnyZod = None,
  TForm extends AnyZod = None,
>(
  options: InputSchemas<TBody, TQuery, TParams, TForm>,
  handler: (
    ctx: Input<z.infer<TBody>, z.infer<TQuery>, z.infer<TParams>, z.infer<TForm>> & {
      request: Request;
      supabase: SupabaseClient;
      user: User;
    },
  ) => Promise<Response>,
) {
  return guarded(async (request, args) => {
    const supabase = (await createClient()) as SupabaseClient;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return jsonError(SIGNED_OUT, 401);
    const parsed = await readInput(request, args, options);
    if (!parsed.ok) return parsed.response;
    return handler({ request, supabase, user, ...parsed.input });
  });
}

/**
 * No sign-in. Repeated calls from one address are slowed (20 a minute unless
 * `limit` says otherwise); `name` keeps each route's count separate. The path
 * must also be listed as public in middleware.ts.
 */
export function publicRoute<
  TBody extends AnyZod = None,
  TQuery extends AnyZod = None,
  TParams extends AnyZod = None,
  TForm extends AnyZod = None,
>(
  options: InputSchemas<TBody, TQuery, TParams, TForm> & { name: string; limit?: { limit: number; windowMs: number } },
  handler: (
    ctx: Input<z.infer<TBody>, z.infer<TQuery>, z.infer<TParams>, z.infer<TForm>> & { request: Request },
  ) => Promise<Response>,
) {
  return guarded(async (request, args) => {
    const limited = limitPublicRequest(request, options.name, options.limit);
    if (limited) return limited;
    const parsed = await readInput(request, args, options);
    if (!parsed.ok) return parsed.response;
    return handler({ request, ...parsed.input });
  });
}
