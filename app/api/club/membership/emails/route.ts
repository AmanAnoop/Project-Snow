import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { APPLICANT_DECISIONS, applicantEmail, applicantEmailsOn } from "@/lib/club-applicant-email";

/** Whether applicants are emailed, and what they would be sent. */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const [org, permission] = await Promise.all([
    supabase.from("organizations").select("name, settings").eq("id", orgId).maybeSingle(),
    supabase.rpc("has_permission", { p_org_id: orgId, p_permission: "manage_org_settings" }),
  ]);
  const failed = org.error ?? permission.error;
  if (failed) return dbError(failed, { where: "club.membership.emails.GET" });
  if (!org.data) return NextResponse.json({ error: "We couldn't find that chapter." }, { status: 404 });

  return NextResponse.json({
    on: applicantEmailsOn(org.data.settings),
    canChange: permission.data === true,
    preview: Object.keys(APPLICANT_DECISIONS).map((status) => ({ status, ...applicantEmail(String(org.data!.name), status) })),
  });
}

export async function PUT(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { orgId, on } = await request.json();
  if (!orgId || typeof on !== "boolean") return NextResponse.json({ error: "orgId and on required" }, { status: 400 });

  // The database checks who may, and changes this one setting only.
  const { error } = await supabase.rpc("set_applicant_emails", { p_org_id: orgId, p_on: on });
  if (error) return dbError(error, { where: "club.membership.emails.PUT", fallback: "That wasn't saved. Try again." });
  return NextResponse.json({ on });
}
