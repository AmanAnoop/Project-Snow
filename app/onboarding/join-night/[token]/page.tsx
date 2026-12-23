import { createClient } from "@/lib/supabase/server";
import { OnboardingShell } from "@/components/onboarding/onboarding-shell";
import { OnboardingRegalTheme } from "@/components/onboarding/onboarding-regal-theme";
import { JoinWithLink } from "@/components/onboarding/join-with-link";
import { Alert } from "@/components/ui";

export const metadata = { title: "Join your chapter" };
export const dynamic = "force-dynamic";

interface Preview { org_name: string; state: "open" | "off" | "expired" }

/** Where the join night QR code points. Works before sign-in. */
export default async function JoinNightPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const supabase = await createClient();
  const [{ data: previewRows }, { data: { user } }] = await Promise.all([
    supabase.rpc("join_link_preview", { p_token: token }),
    supabase.auth.getUser(),
  ]);
  const preview = (Array.isArray(previewRows) ? previewRows[0] : previewRows) as Preview | undefined;

  return (
    <>
      <OnboardingRegalTheme />
      <OnboardingShell
        title={preview ? `Join ${preview.org_name}` : "This link does not work"}
        subtitle={preview?.state === "open" ? "Sign in, then tap Join. You join as a member." : "Ask an officer for the current code."}
      >
        {!preview ? (
          <Alert type="warning" title="Link not found" description="Check that you scanned the code on the screen, or ask an officer for a new one." />
        ) : preview.state === "off" ? (
          <Alert type="warning" title="Joining is closed" description="An officer turned this code off. Ask them to turn it back on or show a new one." />
        ) : preview.state === "expired" ? (
          <Alert type="warning" title="This code has expired" description="Ask an officer to show a new code." />
        ) : null}
        <JoinWithLink
          kind="join_night"
          token={token}
          returnPath={`/onboarding/join-night/${encodeURIComponent(token)}`}
          signedInEmail={user?.email ?? null}
          open={preview?.state === "open"}
        />
      </OnboardingShell>
    </>
  );
}
