import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { GREEK_ROLES, SPORTS_ROLES } from "@/lib/permissions";

/** Roles that may manage memberships. Matches the database policy (is_org_admin). */
const ADMIN_ROLES = ["owner", "president", "advisor"];
/** Roles only an owner or president may hand out, change or remove. */
const EXECUTIVE_ROLES = ["owner", "president"];
const ASSIGNABLE_ROLES = new Set<string>([...GREEK_ROLES, ...SPORTS_ROLES]);

const bodySchema = z.object({
  orgId: z.string().uuid(),
  memberId: z.string().uuid(),
  role: z.string().refine((r) => ASSIGNABLE_ROLES.has(r), "Unknown role").optional(),
  status: z.enum(["active", "inactive", "alumni", "new_member", "suspended", "removed"]).optional(),
});

function forbidden(message: string) {
  return NextResponse.json({ error: message }, { status: 403 });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.issues }, { status: 400 });
  }
  const { orgId, memberId, role, status } = parsed.data;
  if (role === undefined && status === undefined) {
    return NextResponse.json({ error: "role or status required" }, { status: 400 });
  }

  const { data: mine } = await supabase
    .from("org_members")
    .select("id, role")
    .eq("user_id", user.id)
    .eq("org_id", orgId)
    .eq("status", "active")
    .maybeSingle();
  const myRole = String(mine?.role ?? "");
  if (!ADMIN_ROLES.includes(myRole)) return forbidden("Forbidden");

  const { data: target } = await supabase
    .from("org_members")
    .select("id, role, status, user_id")
    .eq("id", memberId)
    .eq("org_id", orgId)
    .maybeSingle();
  if (!target) return NextResponse.json({ error: "Member not found" }, { status: 404 });

  const targetRole = String(target.role);
  const iAmExecutive = EXECUTIVE_ROLES.includes(myRole);

  if (target.user_id === user.id) {
    return forbidden("You cannot change your own role or status. Ask another officer.");
  }
  // An advisor can manage general roles but never executives.
  if (!iAmExecutive && (EXECUTIVE_ROLES.includes(targetRole) || (role !== undefined && EXECUTIVE_ROLES.includes(role)))) {
    return forbidden("Only the owner or president can change executive roles.");
  }
  // Ownership is only handed out, changed or removed by an owner.
  if (myRole !== "owner" && (targetRole === "owner" || role === "owner")) {
    return forbidden("Only an owner can change ownership.");
  }

  const losesOwnership =
    targetRole === "owner" && ((role !== undefined && role !== "owner") || (status !== undefined && status !== "active"));
  if (losesOwnership) {
    const { count } = await supabase
      .from("org_members")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .eq("role", "owner")
      .eq("status", "active");
    if ((count ?? 0) <= 1) {
      return NextResponse.json({ error: "A chapter needs at least one owner. Make someone else an owner first." }, { status: 409 });
    }
  }

  const updates: Record<string, unknown> = {};
  if (role !== undefined) updates.role = role;
  if (status !== undefined) updates.status = status;

  const { data, error } = await supabase
    .from("org_members")
    .update(updates)
    .eq("id", memberId)
    .eq("org_id", orgId)
    .select("*, profiles(full_name, avatar_url), member_profiles(id, full_name, email)")
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return forbidden("That change is not allowed.");
  return NextResponse.json(data);
}
