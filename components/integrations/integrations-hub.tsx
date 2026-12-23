"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Alert, Badge, Card, ErrorState, PageSkeleton, Section } from "@/components/ui";
import { StripeIntegrationCard } from "@/components/integrations/stripe-integration-card";
import { TwilioIntegrationCard } from "@/components/integrations/twilio-integration-card";
import { ResendIntegrationCard } from "@/components/integrations/resend-integration-card";
import { BankConnectCard } from "@/components/finance/bank-connect-card";
import { IntegrationKeysStatusPanel } from "@/components/integrations/integration-keys-status-panel";
import { isFinanceOfficerRole } from "@/lib/finance-access";
import type { RoleName } from "@/lib/permissions";
import { usePermissions } from "@/hooks/use-permissions";

interface IntegrationsHubProps {
  orgId: string | null;
  stripeAccountId: string | null;
  role: RoleName;
}

export function IntegrationsHub({ orgId, stripeAccountId, role }: IntegrationsHubProps) {
  const [launch, setLaunch] = useState<{ affected: string[]; steps: string[]; cardPayments: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [stripe, setStripe] = useState<{
    platformConfigured: boolean;
    reachable: boolean | null;
  }>({ platformConfigured: false, reachable: null });
  const [rows, setRows] = useState<Array<{
    id: string;
    configured: boolean;
    live: boolean;
    hint?: string;
  }>>([]);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setLoading(true);
    setFailed(false);
    setLaunch(null);
    const get = async (url: string) => {
      const response = await fetch(url, options);
      if (!response.ok) throw new Error();
      return response.json();
    };
    Promise.all([
      get("/api/integrations/status"),
      orgId ? get(`/api/integrations/launch?org_id=${encodeURIComponent(orgId)}`) : null,
    ]).then(([data, setup]) => {
      setRows(data.integrations ?? []);
      setStripe(data.stripe);
      setLaunch(setup);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [orgId, retry]);

  const stripeRow = rows.find((r) => r.id === "stripe");
  const twilioRow = rows.find((r) => r.id === "twilio");
  const resendRow = rows.find((r) => r.id === "resend");
  const { can, loading: accessLoading } = usePermissions();
  const isAdmin = can("manage_org_settings");
  const isFinanceOfficer = isFinanceOfficerRole(role);
  const canTestSms = can("send_mass_texts");

  if (loading || accessLoading) return <PageSkeleton />;
  if (failed) return <ErrorState title="Could not load chapter setup" onRetry={() => setRetry((value) => value + 1)} />;

  return (
    <div className="space-y-6">
      {launch && (
        <Section title="Chapter setup">
          {launch.steps.map((step) => <p key={step} className="border-b border-border py-2 text-sm">{step}</p>)}
          {launch.affected.length > 0 && <Alert type="warning" title="Some automatic work is delayed"
            description={`${launch.affected.join(", ")} may be late. Contact the platform team if you need help.`} />}
        </Section>
      )}

      {orgId && isFinanceOfficer ? (
        <BankConnectCard orgId={orgId} variant="compact" />
      ) : orgId ? (
        <Card padding="sm">
          <p className="text-sm text-muted-foreground">
            Bank account linking is available to finance officers (treasurer, president, or VP) in Settings → Integrations.
          </p>
        </Card>
      ) : null}

      {launch && !launch.cardPayments ? (
        <p className="border-b border-border py-2 text-sm">Card payments are coming later.</p>
      ) : orgId && isAdmin ? (
        <StripeIntegrationCard
          orgId={orgId}
          stripeAccountId={stripeAccountId}
          platformConfigured={stripe.platformConfigured}
          platformReachable={stripe.reachable}
          webhookConfigured={Boolean(stripeRow?.live)}
        />
      ) : (
        <Card padding="sm">
          <p className="text-sm text-muted-foreground">
            Stripe Connect is available to org admins in Settings → Integrations.
          </p>
          {stripeRow && (
            <Badge
              className="mt-2"
              label={stripeRow.live ? "Stripe live" : "Stripe not ready"}
              color={stripeRow.live ? "green" : "yellow"}
            />
          )}
        </Card>
      )}

      {orgId ? (
        <TwilioIntegrationCard
          orgId={orgId}
          configured={Boolean(twilioRow?.configured)}
          live={Boolean(twilioRow?.live)}
          canTest={canTestSms}
        />
      ) : null}

      <ResendIntegrationCard
        configured={Boolean(resendRow?.configured)}
        live={Boolean(resendRow?.live)}
      />

      <IntegrationKeysStatusPanel role={role} />

      <p className="text-xs text-muted-foreground">
        <Link href="/settings?tab=integrations" className="underline">
          Settings → Integrations
        </Link>{" "}
        is the home for payment and messaging setup.
      </p>
    </div>
  );
}
