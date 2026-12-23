"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Alert, Button } from "@/components/ui";

interface JoinWithLinkProps {
  kind: "join_night" | "officer_invite";
  token: string;
  /** Path of this page, so sign-in comes back here. */
  returnPath: string;
  signedInEmail: string | null;
  /** The link still works. */
  open: boolean;
}

/**
 * Sign in (Google first), then join through a join night link or accept an
 * officer invite. Every outcome is shown on screen.
 */
export function JoinWithLink({ kind, token, returnPath, signedInEmail, open }: JoinWithLinkProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (!open) return null;

  if (!signedInEmail) {
    const next = encodeURIComponent(returnPath);
    return (
      <div className="space-y-3">
        <Button className="w-full" onClick={() => { window.location.href = `/api/auth/oauth?provider=google&next=${next}`; }}>
          Continue with Google
        </Button>
        <p className="text-center text-sm text-muted">
          Or <Link className="underline" href={`/login?next=${next}`}>sign in with email</Link> ·{" "}
          <Link className="underline" href={`/signup?next=${next}`}>create an account</Link>
        </p>
        {kind === "join_night" && (
          <p className="text-center text-xs text-muted">Use the email your chapter has on file so you are matched right away.</p>
        )}
      </div>
    );
  }

  async function go() {
    setBusy(true);
    setError(null);
    const res = await fetch(kind === "join_night" ? "/api/onboarding/join-night" : "/api/onboarding/officer-invite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { error?: string; outcome?: string; redirectTo?: string } | undefined;
    setBusy(false);
    if (!res || !res.ok) {
      setError(data?.error ?? "That did not work. Check your connection and try again.");
      return;
    }
    if (data?.outcome === "pending") {
      setPending(true);
      return;
    }
    router.push(data?.redirectTo ?? "/home");
    router.refresh();
  }

  if (pending) {
    return (
      <Alert
        type="info"
        title="An officer will check you in"
        description="You are not on the roster under this email yet, so an officer has been asked to approve you. You will get a notice when you are in."
      />
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Signed in as {signedInEmail}</p>
      {error && <Alert type="error" title="Could not finish" description={error} />}
      <Button className="w-full" loading={busy} onClick={go}>
        {kind === "join_night" ? "Join the chapter" : "Accept the seat"}
      </Button>
    </div>
  );
}
