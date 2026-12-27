import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { getStoredFeatureFlags, resolveOrgFeatureFlags } from "@/lib/platform-feature-flags";
import { getProductId } from "@/lib/org-product";
import { POSITION_EDITOR_ROLES } from "@/lib/positions";
import { loadPositions } from "@/lib/positions-db";
import { buildSidebarNavigation } from "@/lib/sidebar-navigation";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * The chapter's seats for "Preview as a seat" (#290), behind seat_preview.
 * Only the owner and president use it. It sends each seat's name and what it
 * may do, and nothing about who holds it: the preview fills in example people
 * and numbers, never real records.
 */

const OFF = "Seat preview isn't turned on for this chapter.";

export const GET = orgRoute(
  { query: z.object({ org_id: uuid }), roles: POSITION_EDITOR_ROLES },
  async ({ supabase, orgId }) => {
    const service = await createServiceClient();
    const { data: org } = await service.from("organizations").select("type, settings").eq("id", orgId).maybeSingle();
    const flags = resolveOrgFeatureFlags(await getStoredFeatureFlags(service), [org?.settings ?? {}]);
    if (!flags.seat_preview) return jsonError(OFF, 404);

    // The menu is the same for every seat today: the chapter's own, by type and switches.
    const menu = buildSidebarNavigation(getProductId(String(org?.type ?? "fraternity")), { featureFlags: flags })
      .flatMap((section) => section.items.map((item) => item.label));
    const positions = await loadPositions(supabase, orgId);
    return NextResponse.json({
      menu: [...new Set(menu)],
      seats: positions.map((p) => ({ id: p.id, title: p.title, permissions: p.permissions })),
    });
  },
);
