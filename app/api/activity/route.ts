import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { loadActivity, type ActivityEntity } from "@/lib/activity";

const ENTITIES = ["event", "task", "risk_checklist", "reimbursement", "payment", "form", "trip", "campaign", "pnm"] as const;

/** Timeline for one record. RLS limits it to members of the organization. */
export const GET = orgRoute(
  {
    query: z.object({
      org_id: uuid,
      entity_type: z.enum(ENTITIES),
      entity_id: uuid,
    }),
  },
  async ({ supabase, orgId, query }) => {
    const events = await loadActivity(supabase, orgId, query.entity_type as ActivityEntity, query.entity_id);
    return NextResponse.json({ events });
  },
);
