import { createClient } from "@/lib/supabase/server";
import { OnboardingShell } from "@/components/onboarding/onboarding-shell";
import { OnboardingRegalTheme } from "@/components/onboarding/onboarding-regal-theme";
import { JoinWithLink } from "@/components/onboarding/join-with-link";
import { Alert } from "@/components/ui";

export const metadata = { title: "Officer invite" };
export const dynamic = "force-dynamic";

interface Preview { org_name: string; seat_title: string; state: "open" | "used" | "revoked" | "expired" }

const CLOSED: Record<Exclude<Preview["state"], "open">, { title: string; description: string }> = {
  used: { title: "This invite was already used", description: "Each officer invite works once. If you have not taken the seat, ask the president for a new invite." },
  revoked: { title: "This invite was taken back", description: "Ask the president if you should still have this seat." },
  expired: { title: "This invite has expired", description: "Ask the president to send a new one." },
};

/** Where an officer invite link points. Works once, for the invited email. */
export default async function OfficerInvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const supabase = await createClient();
  const [{ data: previewRows }, { data: { user } }] = await Promise.all([
    supabase.rpc("officer_invite_preview", { p_token: token }),
    supabase.auth.getUser(),
  ]);
  const preview = (Array.isArray(previewRows) ? previewRows[0] : previewRows) as Preview | undefined;
  const closed = preview && preview.state !== "open" ? CLOSED[preview.state] : null;

  return (
    <>
      <OnboardingRegalTheme />
      <OnboardingShell
        title={preview ? `${preview.seat_title} at ${preview.org_name}` : "This invite does not work"}
        subtitle="Sign in with the email the invite was sent to, then accept."
      >
        {!preview && <Alert type="warning" title="Invite not found" description="Check the link, or ask the president to send a new one." />}
        {closed && <Alert type="warning" title={closed.title} description={closed.description} />}
        <JoinWithLink
          kind="officer_invite"
          token={token}
          returnPath={`/onboarding/officer-invite/${encodeURIComponent(token)}`}
          signedInEmail={user?.email ?? null}
          open={preview?.state === "open"}
        />
      </OnboardingShell>
    </>
  );
}
