# Shared tools for module owners

Agents 01–03 are merged. See [access changes](access-changes.md) and [module handoffs](requests.md). Keep private-record and approval checks when adopting these helpers.

## Permissions

Use the signed-in client. Resolve the chapter and event from authorized records. In lib/api-org-role.ts both helpers return a response on denial and null on success. Use the explicit helper inside orgRoute for seat-aware access until the wrapper is updated.

```ts
const denied = await requirePermission(supabase, orgId, "manage_tasks");
if (denied) return denied;

// Separate event handler
const blocked = await requireEventPermission(supabase, eventId, "scan_tickets");
if (blocked) return blocked;

// In a component, from hooks/use-permissions.ts
const {loading, can} = usePermissions();
const showAction = !loading && can("manage_tasks");
```

In database policies use public.has_permission(org_id, 'manage_tasks') or public.has_event_permission(event_id, 'scan_tickets') with the row's own identifiers.

## Routes, paging and errors

Use orgRoute in lib/api/org-route.ts, dbError in lib/api/errors.ts and the list helpers in lib/supabase/paging.ts.

```ts
export const GET = orgRoute({query: z.object({org_id: uuid})},
  async ({supabase, orgId}) => {
    const denied = await requirePermission(supabase, orgId, "manage_tasks");
    if (denied) return denied;
    const {data, error} = await fetchAllRows(() =>
      supabase.from("tasks").select("id, title").eq("org_id", orgId));
    if (error) return dbError(error, {where: "tasks.list"});
    return NextResponse.json(data);
  });

const q = pageQuery.parse(params);
const page = await fetchPage((from, to) => supabase.from("tasks")
  .select("id, title", {count:"exact"}).eq("org_id", orgId)
  .order("id").range(from, to), {page:q.page, pageSize:q.page_size});
```

## Private files

Use lib/supabase/private-files.ts. Save the path. Compute allowed from the authenticated caller and the saved record each time the file opens.

```ts
const owner = {orgId: row.org_id};
const up = await uploadPrivateFile(supabase, {bucket:"receipts", owner, file,
  path: row.org_id + "/" + crypto.randomUUID() + ".pdf"});
if (!up.ok) return jsonError(up.error, up.status);
// Store up.path in receipt_url. On a later read:
const link = await createPrivateFileLink(supabase,
  {bucket:"receipts", owner, stored:row.receipt_url, canView:allowed});
if (!link.ok) return jsonError(link.error, link.status);
```

## Links and confirmation

Use publicAppUrl("/payments", requestOrigin(request)) from lib/supabase/public-config.ts with requestOrigin from lib/auth-providers.ts. Scheduled jobs use publicAppUrl("/payments") and need a public origin.

In a component use const confirm = useConfirm() from components/ui/confirm-dialog.tsx and await confirm({title:"Save changes?", confirmLabel:"Save"}) before submitting. Use ConfirmDialog for a required reason.
