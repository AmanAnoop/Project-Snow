"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function SettingsError(props: RouteErrorProps) {
  return <RouteError {...props} title="Settings didn't load" />;
}
