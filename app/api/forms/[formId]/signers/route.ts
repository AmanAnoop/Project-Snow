import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAnyPermission } from "@/lib/api-org-role";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { createServiceClient } from "@/lib/supabase/server";
import { loadFormSigners } from "@/lib/form-signers-server";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { createNotification } from "@/lib/notifications";
import { logActivity } from "@/lib/activity";
import { formatInZone } from "@/lib/datetime";
import { logError } from "@/lib/api/errors";
import { FORM_MANAGERS, reminderOutcome } from "@/lib/form-signers";

type Ctx = { params: Promise<{ formId: string }> };

/** Officers: who has signed this form and who still needs to. */
export async function GET(request: Request, { params }: Ctx) {
  const { formId } = await params;
  return orgRoute({ query: z.object({ org_id: uuid }) }, async ({ supabase, orgId }) => {
    const denied = await requireAnyPermission(supabase, orgId, FORM_MANAGERS);
    if (denied) return denied;
    if (!uuid.safeParse(formId).success) return jsonError("Form not found", 404);
    const timeZone = await loadOrgTimeZone(supabase, orgId);
    const report = await loadFormSigners(supabase, await createServiceClient(), orgId, formId, timeZone);
    if (!report) return jsonError("Form not found", 404);
    return NextResponse.json(report);
  })(request);
}

/** Officers: send an in-app reminder to everyone who still needs to sign. */
export async function POST(request: Request, { params }: Ctx) {
  const { formId } = await params;
  return orgRoute({ body: z.object({ orgId: uuid }) }, async ({ supabase, user, orgId }) => {
    const denied = await requireAnyPermission(supabase, orgId, FORM_MANAGERS);
    if (denied) return denied;
    if (!uuid.safeParse(formId).success) return jsonError("Form not found", 404);
    const timeZone = await loadOrgTimeZone(supabase, orgId);
    const report = await loadFormSigners(supabase, await createServiceClient(), orgId, formId, timeZone);
    if (!report) return jsonError("Form not found", 404);
    if (report.audience === "none") {
      return jsonError("This form isn't required, so nobody needs a reminder.", 400);
    }

    const due = report.form.due_date
      ? (report.overdue ? ` It was due ${formatInZone(report.form.due_date, "date", timeZone)}.` : ` Due ${formatInZone(report.form.due_date, "date", timeZone)}.`)
      : "";
    const why = report.event ? ` for ${report.event.title}` : "";

    let reminded = 0;
    let noAccount = 0;
    for (const person of report.notSigned) {
      if (!person.userId) {
        noAccount += 1;
        continue;
      }
      const { error } = await createNotification(supabase, {
        userId: person.userId,
        orgId,
        type: "form_missing",
        title: report.overdue ? "Overdue form to sign" : "Form to sign",
        body: `Please sign "${report.form.title}"${why}.${due}`,
        link: `/forms/${report.form.id}/fill`,
      });
      if (error) logError("forms.signers.remind", error);
      else reminded += 1;
    }
    const owing = report.notSigned.length;
    const { failed, message } = reminderOutcome({ owing, reminded, noAccount });

    await logActivity(supabase, {
      orgId,
      actorId: user.id,
      entityType: "form",
      entityId: report.form.id,
      action: "reminders_sent",
      summary: `reminded ${reminded} member${reminded === 1 ? "" : "s"} to sign "${report.form.title}"`,
    });

    if (failed > 0 && reminded === 0) return NextResponse.json({ error: message, owing, reminded, failed, noAccount }, { status: 502 });
    return NextResponse.json({ owing, reminded, failed, noAccount, message });
  })(request);
}
