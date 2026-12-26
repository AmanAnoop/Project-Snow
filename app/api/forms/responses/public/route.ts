import { NextResponse } from "next/server";
import { z } from "zod";
import { logError } from "@/lib/api/errors";
import { jsonError, publicRoute } from "@/lib/api/org-route";
import {
  checkPublicAnswers,
  isPublicFormClosed,
  isSignature,
  MAX_EMAIL,
  MAX_NAME,
  MAX_SIGNATURE,
  MAX_SUBMISSION_BYTES,
  readTextUpTo,
  visibleFields,
  type PublicFormField,
} from "@/lib/form-public";
import { createServiceClient } from "@/lib/supabase/server";

const submission = z.object({
  token: z.string().min(8, "This form link isn't valid.").max(200, "This form link isn't valid."),
  submitterName: z.string({ required_error: "Enter your name to submit." }).trim()
    .min(1, "Enter your name to submit.").max(MAX_NAME, `Use ${MAX_NAME} characters or fewer for your name.`),
  submitterEmail: z.string().trim().max(MAX_EMAIL, "That email address is too long.").nullish(),
  responses: z.record(z.union([z.string(), z.boolean()])),
  signature: z.string().max(MAX_SIGNATURE, "That signature is too large. Clear it and sign again.")
    .refine((value) => value === "" || isSignature(value), "Clear the signature and sign again.").nullish(),
});

const BAD_INPUT = "Some of the answers are missing or not valid. Check them and try again.";

/** Anonymous form submission via share token. */
export const POST = publicRoute(
  { name: "form-submit", limit: { limit: 10, windowMs: 60_000 } },
  async ({ request }) => {
    const text = await readTextUpTo(request, MAX_SUBMISSION_BYTES);
    if (text === null) return jsonError("Your answers are too large to send. Shorten them or sign again, then submit.", 413);

    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return jsonError(BAD_INPUT, 400);
    }
    const parsed = submission.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const ours = issue && issue.code !== "invalid_type" && issue.code !== "invalid_union";
      return jsonError(ours || issue?.path[0] === "submitterName" ? issue.message : BAD_INPUT, 400);
    }
    const { token, submitterName, submitterEmail, responses, signature } = parsed.data;

    const supabase = await createServiceClient();
    const { data: form, error: formError } = await supabase
      .from("forms")
      .select("id, org_id, fields, due_date, organizations(timezone)")
      .eq("share_token", token)
      .maybeSingle();
    if (formError) throw formError;
    if (!form) return jsonError("This form link is invalid or has been removed.", 404);

    const org = form.organizations as { timezone?: string | null } | { timezone?: string | null }[] | null;
    if (isPublicFormClosed(form.due_date, (Array.isArray(org) ? org[0] : org)?.timezone)) {
      return jsonError("This form is closed and no longer takes answers.", 410);
    }

    const checked = checkPublicAnswers((form.fields ?? []) as PublicFormField[], responses);
    if (!checked.ok) return jsonError(checked.error, 400);
    // Kept only when the person was asked to sign, not when that question was hidden.
    const signed = visibleFields((form.fields ?? []) as PublicFormField[], responses).some((field) => field.type === "signature");

    const { data: row, error } = await supabase
      .from("form_responses")
      .insert({
        form_id: form.id,
        member_id: null,
        responses: {
          ...checked.answers,
          _submitter_name: submitterName,
          _submitter_email: submitterEmail || null,
        },
        signature: signed ? signature || null : null,
      })
      .select("id, submitted_at")
      .single();
    if (error) throw error;

    // Anonymous submitter: the audit row has no actor, so the server writes it.
    const { error: auditError } = await supabase.from("audit_logs").insert({
      org_id: form.org_id,
      actor_id: null,
      action: "public_form_submitted",
      resource_type: "form_responses",
      resource_id: row.id,
      metadata: { form_id: form.id, submitter: submitterName },
    });
    if (auditError) logError("forms.responses.public audit", auditError);

    return NextResponse.json(row, { status: 201 });
  },
);
