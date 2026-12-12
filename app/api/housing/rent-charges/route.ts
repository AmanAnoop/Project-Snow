import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid, jsonError } from "@/lib/api/org-route";
import { createHousingRentCharges } from "@/lib/housing-rent";
import { validateTerm } from "@/lib/housing-charges";
import { canManageHousing } from "@/lib/housing-access";

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * Generate a semester's rent charges from room assignments (one per assignment
 * per month, or one per semester). `preview: true` returns the plan only.
 */
export const POST = orgRoute(
  {
    body: z.object({
      orgId: uuid,
      term: z.object({ start: dateKey, end: dateKey, label: z.string().trim().min(1).max(60) }),
      preview: z.boolean().optional(),
    }),
  },
  async ({ supabase, user, orgId, role, body }) => {
    if (!canManageHousing(role)) return jsonError("Only housing and finance officers can post rent.", 403);
    const invalid = validateTerm(body.term);
    if (invalid) return jsonError(invalid, 400);

    const result = await createHousingRentCharges(supabase, orgId, {
      term: body.term,
      actorId: user.id,
      preview: body.preview,
    });
    if (result.failed > 0 && result.created === 0) return jsonError(result.message, 500);

    return NextResponse.json({
      success: true,
      created: result.created,
      skipped: result.skipped,
      failed: result.failed,
      planned: result.planned,
      notCharged: result.notCharged,
      message: result.created > 0
        ? `${result.message} They show on Payments / Dues and under Housing & rent on Budget.`
        : result.message,
    });
  },
);
