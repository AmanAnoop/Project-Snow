"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function StudyHoursError(props: RouteErrorProps) {
  return <RouteError {...props} title="Study hours didn't load" />;
}
