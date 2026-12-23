"use client";

import { Bell, BellOff, BellRing } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader } from "@/components/ui";
import { usePushNotifications } from "@/hooks/use-push-notifications";

interface PushSettingsPanelProps {
  compact?: boolean;
}

export function PushSettingsPanel({ compact }: PushSettingsPanelProps) {
  const push = usePushNotifications();

  if (!push.checkSupport()) {
    return compact ? null : (
      <Alert type="info" title="This browser can't show alerts" description="Try a different browser, or add TouseOS to your phone's home screen." />
    );
  }

  const statusLabel = push.subscribed
    ? "Enabled"
    : push.permission === "denied"
      ? "Blocked"
      : "Off";
  const statusColor = push.subscribed ? "green" : push.permission === "denied" ? "red" : "gray";

  return (
    <Card padding={compact ? "sm" : "md"}>
      <CardHeader
        title="Phone and browser alerts"
        description="Get alerts even when TouseOS is in the background"
        icon={push.subscribed ? <BellRing size={16} className="text-greek-600" /> : <Bell size={16} />}
        action={<Badge label={statusLabel} color={statusColor} dot />}
      />

      {!push.vapidConfigured && (
        <Alert
          type="warning"
          title="Phone and browser alerts are not set up yet"
          description="The chapter owner needs to finish setup before alerts can reach your phone or browser. You still see every alert here."
          className="mb-3"
        />
      )}

      {push.permission === "denied" && (
        <Alert
          type="warning"
          title="Alerts are blocked for this site"
          description="Turn on notifications for TouseOS in your browser or phone settings, then try again."
          className="mb-3"
        />
      )}

      <div className="flex gap-2 flex-wrap">
        {!push.subscribed ? (
          <Button
            size="sm"
            onClick={() => push.enablePush()}
            loading={push.loading}
            disabled={!push.vapidConfigured || push.permission === "denied"}
            icon={<Bell size={14} />}
          >
            Turn on alerts
          </Button>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => push.disablePush()}
            loading={push.loading}
            icon={<BellOff size={14} />}
          >
            Turn off alerts
          </Button>
        )}
      </div>
    </Card>
  );
}
