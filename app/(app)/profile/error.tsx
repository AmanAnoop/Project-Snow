"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function ProfileError(props: RouteErrorProps) {
  return <RouteError {...props} title="Your profile didn't load" />;
}
