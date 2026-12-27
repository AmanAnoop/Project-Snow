import { NextResponse } from "next/server";
import { z } from "zod";
import { dbError } from "@/lib/api/errors";
import { requireAnyPermission } from "@/lib/api-org-role";
import { closeoutOn, REMOVE_CONTACTS_SETTING } from "@/lib/recruitment-closeout";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/paging";

const body = z.object({
  orgId: z.string().min(1),
  action: z.enum(["closeout", "restore", "retention"]),
  pnmId: z.string().optional(),
  removeContacts: z.boolean().optional(),
  /** The recruits the officer was shown. */
  pnmIds: z.array(z.string()).max(5000).optional(),
});

async function signedIn(orgId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { refused: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const denied = await requireAnyPermission(supabase, orgId, ["manage_recruitment"]);
  return denied ? { refused: denied } : { supabase };
}

export async function GET(request: Request) {
  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });
  const { supabase, refused } = await signedIn(orgId);
  if (refused) return refused;
  if (!(await closeoutOn(orgId))) return NextResponse.json({ on: false });

  const [leads, org] = await Promise.all([
    fetchAllRows<{ id: string; full_name: string; archived_at: string | null }>(() => supabase.from("pnm_leads").select("id, full_name, archived_at").eq("org_id", orgId)),
    supabase.from("organizations").select("settings").eq("id", orgId).maybeSingle(),
  ]);
  if (leads.error) return dbError(leads.error, { where: "pnm.closeout.GET" });
  const rows = [...leads.data].sort((a, b) => a.full_name.localeCompare(b.full_name));
  const settings = (org.data?.settings ?? {}) as Record<string, unknown>;
  return NextResponse.json({
    on: true,
    removeContacts: settings[REMOVE_CONTACTS_SETTING] === true,
    activeIds: rows.filter((l) => !l.archived_at).map((l) => l.id),
    archived: rows.filter((l) => l.archived_at),
  });
}

export async function POST(request: Request) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "That didn't work. Refresh and try again." }, { status: 400 });
  const { orgId, action, pnmId, removeContacts, pnmIds } = parsed.data;
  if (action === "closeout" && (!pnmIds?.length || removeContacts === undefined)) {
    return NextResponse.json({ error: "Check the list and confirm it again." }, { status: 400 });
  }
  const { supabase, refused } = await signedIn(orgId);
  if (refused) return refused;
  if (!(await closeoutOn(orgId))) return NextResponse.json({ error: "Closeout isn't switched on for this chapter." }, { status: 403 });

  const [name, args] =
    action === "closeout" ? ["pnm_closeout", { p_org_id: orgId, p_pnm_ids: pnmIds, p_remove_contacts: removeContacts }]
    : action === "restore" ? ["pnm_restore", { p_org_id: orgId, p_pnm_id: pnmId }]
    : ["set_recruit_retention", { p_org_id: orgId, p_remove_contacts: removeContacts === true }];
  const { data, error } = await supabase.rpc(name as string, args as Record<string, unknown>);
  if (error) return dbError(error, { where: `pnm.closeout.${action}` });
  return NextResponse.json({ ok: true, archived: action === "closeout" ? data : undefined });
}
