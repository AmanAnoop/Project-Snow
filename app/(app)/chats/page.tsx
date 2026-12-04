"use client";

import { ChatsPageClient } from "@/components/chats/chats-page-client";
import { PageSkeleton } from "@/components/ui";
import { useOrg } from "@/hooks/use-org";

export default function ChatsPage() {
  const { orgId, orgName, userId, role, loading } = useOrg();

  if (loading) {
    return <PageSkeleton stats={0} rows={5} />;
  }

  if (!orgId || !userId) {
    return null;
  }

  return (
    <ChatsPageClient
      orgId={orgId}
      orgName={orgName}
      userId={userId}
      role={role}
    />
  );
}
