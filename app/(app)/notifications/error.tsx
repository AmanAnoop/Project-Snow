"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function NotificationsError(props: RouteErrorProps) {
  return <RouteError {...props} title="Notifications didn't load" />;
}
