import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";

/** Posts an announcement to the chapter feed. The same permission as the database rule and the Messages page. */
export const POST = orgRoute({
  body: z.object({ orgId: uuid, title: z.string().trim().min(1, "Add a title.").max(200), body: z.string().trim().min(1, "Write something.").max(10_000), pinned: z.boolean().nullish() }),
  permission: "send_announcements",
}, async ({ supabase, user, orgId, body: { title, body, pinned } }) => {
  const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", user.id).single();
  const { data, error } = await supabase
    .from("announcements")
    .insert({ org_id: orgId, author_id: user.id, author_name: profile?.full_name ?? "Officer", title, body, audience: ["all"], pinned: Boolean(pinned) })
    .select()
    .single();
  if (error) throw error;
  return NextResponse.json(data, { status: 201 });
});
