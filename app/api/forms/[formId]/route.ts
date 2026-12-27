import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { isSportsWaiverType } from "@/lib/sports-waiver-types";
import { orgToday, waiverCounts } from "@/lib/waiver-status";
import { createClient } from "@/lib/supabase/server";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ formId: string }> },
) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { formId } = await params;
  const { data: form, error } = await supabase.from("forms").select("*").eq("id", formId).single();
  if (error || !form) return NextResponse.json({ error: "Form not found" }, { status: 404 });

  const { data: mp } = await supabase
    .from("member_profiles")
    .select("id")
    .eq("org_id", form.org_id)
    .eq("user_id", user.id)
    .maybeSingle();

  // What this person signed last, with the words and questions it had then.
  let signed: { version: number | null; title: string; description: string | null; fields: unknown; answers: unknown; submittedAt: string | null; current: boolean } | null = null;
  if (mp) {
    const { data: answers, error: answersError } = await supabase
      .from("form_responses")
      .select("responses, submitted_at, form_version, superseded_at")
      .eq("form_id", formId)
      .eq("member_id", mp.id)
      .order("submitted_at", { ascending: false })
      .limit(1);
    if (answersError) return dbError(answersError, { where: "forms.fill.answers", fallback: "Couldn't load this form. Try again." });
    const last = answers?.[0];
    if (last) {
      const { data: version, error: versionError } = await supabase
        .from("form_versions").select("title, description, fields").eq("form_id", formId).eq("version", last.form_version).maybeSingle();
      if (versionError) return dbError(versionError, { where: "forms.fill.version", fallback: "Couldn't load this form. Try again." });
      const words = version ?? form;
      signed = {
        version: last.form_version, title: words.title, description: words.description, fields: words.fields,
        answers: last.responses, submittedAt: last.submitted_at, current: last.superseded_at === null,
      };
    }
  }

  // A team waiver that ended or was taken back is open to sign again, with what was signed before still shown.
  if (signed?.current && mp && isSportsWaiverType(form.type)) {
    const { data: waiver, error: waiverError } = await supabase.from("sports_waivers").select("status, expires_at")
      .eq("org_id", form.org_id).eq("member_id", mp.id).eq("waiver_type", form.type).maybeSingle();
    if (waiverError) return dbError(waiverError, { where: "forms.fill.waiver", fallback: "Couldn't load this form. Try again." });
    if (waiver && !waiverCounts(waiver, await orgToday(supabase, form.org_id))) signed.current = false;
  }

  return NextResponse.json({ form, alreadySubmitted: Boolean(signed?.current), signed, memberId: mp?.id ?? null });
}
