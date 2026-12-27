"use client";

import { RouteError, type RouteErrorProps } from "@/components/ui";

export default function ChatsError(props: RouteErrorProps) {
  return <RouteError {...props} title="Chats didn't load" />;
}
