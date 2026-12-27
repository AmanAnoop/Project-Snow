import { NextResponse } from "next/server";
import { orgToday, waiverCounts } from "@/lib/waiver-status";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { isSportsWaiverType } from "@/lib/sports-waiver-types";
import { requireAnyPermission } from "@/lib/api-org-role";
import { dbError, logError } from "@/lib/api/errors";
import { hiddenAnswer } from "@/lib/api/hidden-rows";
import { FORM_CHANGED, formChanged } from "@/lib/form-revision";
import { fetchAllRows } from "@/lib/supabase/paging";
import { csvRow } from "@/lib/csv";
import { FORM_MANAGERS, responsesCsvRows } from "@/lib/form-signers";

interface FormVersion {
  version: number;
  title: string;
  fields: Array<{ id: string; label: string; type?: string }>;
}

interface AnswerRow {
  id: string;
  form_id: string;
  member_id: string | null;
  responses: Record<string, unknown> | null;
  signature: string | null;
  submitted_at: string | null;
  form_version: number | null;
  superseded_at: string | null;
  member_profiles: { full_name?: string; email?: string } | { full_name?: string; email?: string }[] | null;
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const orgId = searchParams.get("org_id");
  const formId = searchParams.get("form_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const forms = await fetchAllRows<{ id: string }>(() => supabase.from("forms").select("id").eq("org_id", orgId));
  if (forms.error) return dbError(forms.error, { where: "forms.responses.forms" });
  const formIds = forms.data.map((f) => f.id);
  if (formIds.length === 0) return NextResponse.json({ counts: {}, total: 0 });

  if (formId) {
    const exportCsv = searchParams.get("export") === "csv";

    const { data: form, error: formError } = await supabase
      .from("forms")
      .select("id, title, fields")
      .eq("id", formId)
      .eq("org_id", orgId)
      .maybeSingle();
    if (formError) return dbError(formError, { where: "forms.responses.form" });
    if (!form) return NextResponse.json({ error: "Form not found" }, { status: 404 });

    const { data, error } = await fetchAllRows<AnswerRow>(() => supabase
      .from("form_responses")
      .select("id, form_id, member_id, responses, signature, submitted_at, form_version, superseded_at, member_profiles(full_name, email)")
      .eq("form_id", formId));
    if (error) return dbError(error, { where: "forms.responses.GET" });

    // Each answer is shown with the questions as they were when it was given.
    const { data: versions, error: versionsError } = await fetchAllRows<FormVersion>(() => supabase
      .from("form_versions").select("version, title, fields").eq("form_id", formId), { key: "version" });
    if (versionsError) return dbError(versionsError, { where: "forms.responses.versions" });

    if (!exportCsv) {
      return NextResponse.json({ responses: data, versions });
    }

    // Exports are for officers (members only ever see their own response anyway).
    const denied = await requireAnyPermission(supabase, orgId, FORM_MANAGERS);
    if (denied) return denied;
    // Someone let in by a seat may not see every answer. A file with some missing would look complete.
    const service = await createServiceClient();
    const all = await service.from("form_responses").select("form_id", { count: "exact", head: true }).eq("form_id", formId);
    if (all.error) return dbError(all.error, { where: "forms.responses.export", fallback: "Couldn't make the file. Try again." });
    if (data.length < (all.count ?? 0)) return hiddenAnswer();

    const table = responsesCsvRows({
      fields: (form.fields as FormVersion["fields"]) ?? [],
      versions,
      responses: data.map((row) => {
        const mp = [row.member_profiles].flat()[0];
        return {
          responses: row.responses ?? {},
          signature: row.signature,
          submitted_at: row.submitted_at,
          form_version: row.form_version,
          superseded_at: row.superseded_at,
          member_name: mp?.full_name ?? "",
          member_email: mp?.email ?? "",
        };
      }),
    });
    // Formula-safe, quoted cells (lib/csv.ts); BOM so Excel reads UTF-8.
    const csv = "\uFEFF" + table.map(csvRow).join("\r\n");

    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="form-responses-${formId.slice(0, 8)}.csv"`,
      },
    });
  }

  const { data, error } = await fetchAllRows<{ id: string; form_id: string }>(() =>
    supabase.from("form_responses").select("id, form_id").in("form_id", formIds));
  if (error) return dbError(error, { where: "forms.responses.counts" });

  const counts: Record<string, number> = {};
  for (const { form_id } of data) counts[form_id] = (counts[form_id] ?? 0) + 1;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return NextResponse.json({ counts, total });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { formId, formRevision, responses, signature } = body as {
    formId: string;
    /** The words the person's screen showed. If the form changed since, the answer is refused. */
    formRevision?: string;
    responses: Record<string, string | boolean>;
    signature?: string;
  };

  if (!formId || !responses) {
    return NextResponse.json({ error: "formId and responses required" }, { status: 400 });
  }

  const { data: form } = await supabase.from("forms").select("id, org_id, is_required, type, title, revision").eq("id", formId).single();
  if (!form) return NextResponse.json({ error: "Form not found" }, { status: 404 });

  const { data: member, error: memberErr } = await supabase
    .from("member_profiles")
    .select("id, forms_completed, forms_required")
    .eq("org_id", form.org_id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (memberErr || !member) {
    return NextResponse.json({ error: "Not a member of this organization" }, { status: 403 });
  }

  const { data: existing } = await supabase
    .from("form_responses")
    .select("id")
    .eq("form_id", formId)
    .eq("member_id", member.id)
    .is("superseded_at", null)
    .limit(1)
    .maybeSingle();

  const waiverType = form.type && isSportsWaiverType(form.type) ? form.type : null;
  const saveWaiver = async () => (await supabase.from("sports_waivers").upsert(
    {
      org_id: form.org_id,
      member_id: member.id,
      waiver_type: waiverType,
      status: "completed",
      signed_at: new Date().toISOString(),
      document_url: `/forms/${formId}/fill`,
    },
    { onConflict: "org_id,member_id,waiver_type" },
  )).error;
  const countForm = async () => {
    // forms_completed is protected from member sessions by a database trigger.
    const service = await createServiceClient();
    await service.from("member_profiles").update({ forms_completed: (member.forms_completed ?? 0) + 1 }).eq("id", member.id);
  };
  const waiverFailed = (error: unknown) => dbError(error, { where: "forms.responses.waiver", fallback: "Your signature wasn't saved. Try again." });

  // Said before anything is saved. The trip would refuse it later (migration 329).
  if (waiverType === "travel_authorization" && !signature?.trim()) {
    return NextResponse.json({ error: "A travel authorization needs your signature. If there is nowhere to sign, ask an officer to add a signature to this form." }, { status: 400 });
  }

  let signsAgain = false;
  if (existing) {
    if (waiverType) {
      // Signed before, but the waiver never got recorded: finish it.
      const { data: waiver, error: waiverError } = await supabase.from("sports_waivers").select("id, status, expires_at")
        .eq("org_id", form.org_id).eq("member_id", member.id).eq("waiver_type", waiverType).maybeSingle();
      if (waiverError) return waiverFailed(waiverError);
      if (!waiver) {
        const error = await saveWaiver();
        if (error) return waiverFailed(error);
        await countForm();
        return NextResponse.json(existing);
      }
      // Ended or taken back: a new signature is what brings it back.
      signsAgain = !waiverCounts(waiver, await orgToday(supabase, form.org_id));
    }
    if (!signsAgain) return NextResponse.json({ error: "You already submitted this form" }, { status: 409 });
  }

  if (!formRevision || formRevision !== form.revision) return formChanged();

  const { data: row, error } = await supabase
    .from("form_responses")
    .insert({
      form_id: formId,
      member_id: member.id,
      responses,
      signature: signature ?? null,
      // Checked again as it is saved, in case the form changes this moment.
      form_revision: formRevision,
    })
    .select()
    .single();

  if (error?.code === FORM_CHANGED) return formChanged();
  if (error) return dbError(error, { where: "forms.responses.POST", fallback: "Your answers weren't saved. Try again." });

  if (waiverType) {
    const waiverError = await saveWaiver();
    if (waiverError) {
      // Take the answers back, so signing again starts clean. If that fails too, signing again finishes the waiver.
      const service = await createServiceClient();
      const { error: undoError } = await service.from("form_responses").delete().eq("id", row.id);
      if (undoError) logError("forms.responses.undo", undoError);
      return waiverFailed(waiverError);
    }
  }
  // An answer that was still counted when it was replaced isn't counted twice.
  if (!signsAgain) await countForm();

  return NextResponse.json(row, { status: 201 });
}
