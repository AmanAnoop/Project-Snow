import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";

/** The chapter's private list for the door. It only makes the door ask an officer. For whoever keeps the guest list, by role or seat. */
const access = { permission: "manage_guest_lists", feature: "party_door" } as const;
const NO_STORE = { "Cache-Control": "no-store" };
const entry = {
  name: z.string().trim().min(1, "Type a name.").max(120),
  email: z.union([z.literal(""), z.string().trim().email("Check the email address.").max(254)]).default(""),
  phone: z.string().trim().max(40).refine((p) => !p || /^\D*(\d\D*){7,15}$/.test(p), "Check the phone number.").default(""),
  reason: z.string().trim().min(1, "Say why, in a few words.").max(500),
  reviewOn: z.string().date("Pick a review date."),
};
const row = (b: { name: string; email: string; phone: string; reason: string; reviewOn: string }) => ({ name: b.name, email: b.email || null, phone: b.phone || null, reason: b.reason, review_on: b.reviewOn });

export const GET = orgRoute({ ...access, query: z.object({ org_id: uuid }) }, async ({ supabase, orgId }) => {
  const { data, error } = await supabase.from("chapter_guest_blocks").select("id, name, email, phone, reason, review_on").eq("org_id", orgId).order("review_on");
  if (error) throw error;
  return NextResponse.json(data ?? [], { headers: NO_STORE });
});
export const POST = orgRoute({ ...access, body: z.object({ orgId: uuid, ...entry }) }, async ({ supabase, orgId, body }) => {
  const { error } = await supabase.from("chapter_guest_blocks").insert({ org_id: orgId, ...row(body) });
  if (error) throw error;
  return NextResponse.json({ ok: true }, { status: 201 });
});
export const PATCH = orgRoute({ ...access, body: z.object({ orgId: uuid, id: uuid, ...entry }) }, async ({ supabase, orgId, body }) => {
  const { data, error } = await supabase.from("chapter_guest_blocks").update(row(body)).eq("id", body.id).eq("org_id", orgId).select("id");
  if (error) throw error;
  return data?.length ? NextResponse.json({ ok: true }) : jsonError("That entry is gone. Reload the page.", 404);
});
export const DELETE = orgRoute({ ...access, query: z.object({ org_id: uuid, id: uuid }) }, async ({ supabase, orgId, query }) => {
  const { error } = await supabase.from("chapter_guest_blocks").delete().eq("id", query.id).eq("org_id", orgId);
  if (error) throw error;
  return NextResponse.json({ ok: true });
});
