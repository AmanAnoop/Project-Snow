import { notFound, redirect } from "next/navigation";
import { PartyOffice } from "@/components/party/party-office";
import { loadActiveMembershipServer } from "@/lib/active-org-membership-server";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Party door" };
export const dynamic = "force-dynamic";

/** For people who manage events or keep the guest list, while party_door is on. The database decides both. */
export default async function PartyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/onboarding");
  const membership = await loadActiveMembershipServer(user.id);
  if (!membership) redirect("/onboarding");
  const { data, error } = await supabase.rpc("party_ready", { p_event_id: id });
  if (error || !data) notFound();
  return <PartyOffice eventId={id} orgId={membership.orgId} />;
}
