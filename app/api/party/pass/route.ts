import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, publicRoute } from "@/lib/api/org-route";
import type { PassView } from "@/lib/party/code";
import { hashPass } from "@/lib/party/pass";
import { createServiceClient } from "@/lib/supabase/server";

const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** What a guest's own pass shows. No account. A wrong link and a switched-off door answer the same. */
export const POST = publicRoute(
  { name: "guest-pass", limit: { limit: 40, windowMs: 60_000 }, body: z.object({ token }) },
  async ({ body }) => {
    const { data, error } = await (await createServiceClient()).rpc("guest_pass_view", { p_pass_hash: hashPass(body.token) });
    if (error) throw error;
    if (!data) return jsonError("This pass doesn't work. Ask the person who invited you for a new link.", 404);
    const v = data as Record<string, unknown> & Pick<PassView, "state" | "rides">;
    const view: PassView = {
      state: v.state, rides: v.rides === true,
      ...(v.event ? { guest: String(v.guest), host: (v.host as string | null) ?? null, event: String(v.event), startsAt: String(v.starts_at), endsAt: (v.ends_at as string | null) ?? null, place: (v.place as string | null) ?? null, timeZone: (v.time_zone as string | null) ?? null } : {}),
    };
    return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
  },
);
