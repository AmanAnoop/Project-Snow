import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, publicRoute, uuid } from "@/lib/api/org-route";
import { hashPass, passToken } from "@/lib/party/pass";
import { createServiceClient } from "@/lib/supabase/server";

const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const NO_STORE = { "Cache-Control": "no-store" };
const GONE = "This link doesn't work any more. Ask the person who sent it.";

/** A host's link. Without a name it shows whose it is; with one it adds the guest and answers with their pass. */
export const POST = publicRoute(
  { name: "guest-invite", limit: { limit: 30, windowMs: 60_000 }, body: z.object({
    token,
    join: z.object({ id: uuid, name: z.string().trim().min(1, "Type your name.").max(120), phone: z.string().trim().max(40).optional(), email: z.union([z.literal(""), z.string().trim().email("Check the email address.").max(254)]).optional() }).optional(),
  }) },
  async ({ body }) => {
    const service = await createServiceClient();
    if (!body.join) {
      const { data, error } = await service.rpc("guest_invite_view", { p_token_hash: hashPass(body.token) });
      if (error) throw error;
      if (!data) return jsonError(GONE, 404);
      const v = data as { event: string; starts_at: string; time_zone: string | null; host: string | null };
      return NextResponse.json({ event: v.event, startsAt: v.starts_at, timeZone: v.time_zone, host: v.host }, { headers: NO_STORE });
    }
    const { data, error } = await service.rpc("guest_invite_join", { p_token_hash: hashPass(body.token), p_guest_id: body.join.id, p_name: body.join.name, p_phone: body.join.phone ?? null, p_email: body.join.email ?? null });
    if (error) throw error;
    const pass = passToken(String(data));
    const saved = await service.rpc("guest_pass_set", { p_guest_id: String(data), p_pass_hash: hashPass(pass) });
    if (saved.error) throw saved.error;
    return NextResponse.json({ pass: `/g/${pass}` }, { headers: NO_STORE });
  },
);
