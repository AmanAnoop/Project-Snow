import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";
import { OnboardingRegalTheme } from "@/components/onboarding/onboarding-regal-theme";
import { homePathForOrgType } from "@/lib/resolve-home";
import { normalizeInviteCode } from "@/lib/invite-links";

export const metadata = { title: "Onboarding" };
export const dynamic = "force-dynamic";

export default async function OnboardingRoute({
  searchParams,
}: {
  searchParams: Promise<{ create?: string; code?: string }>;
}) {
  const params = await searchParams;
  const forceCreate = params.create === "1";
  // A member join link carries the chapter's invite code.
  const inviteCode = normalizeInviteCode(params.code);

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (user && !forceCreate && !inviteCode) {
    const { data: m } = await supabase
      .from("org_members")
      .select("org_id, organizations(type)")
      .eq("user_id", user.id)
      .neq("status", "removed")
      .limit(1)
      .maybeSingle();

    if (m) {
      const org = m.organizations as { type?: string } | { type?: string }[] | null;
      const orgType = Array.isArray(org) ? org[0]?.type : org?.type;
      redirect(homePathForOrgType(orgType));
    }
  }

  return (
    <>
      <OnboardingRegalTheme />
      <OnboardingWizard
        mode={forceCreate ? "create" : "welcome"}
        allowBackToDashboard={forceCreate}
        signedInEmail={user?.email ?? null}
        initialInviteCode={inviteCode}
      />
    </>
  );
}
