"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function HousingError(props: RouteErrorProps) {
  return <RouteError {...props} title="Housing didn't load" />;
}
