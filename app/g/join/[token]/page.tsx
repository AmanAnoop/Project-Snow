import { GuestJoin } from "@/components/party/guest-join";

export const dynamic = "force-dynamic";

/** Public. Where a host's link points. */
export default async function GuestJoinPage({ params }: { params: Promise<{ token: string }> }) {
  return <GuestJoin token={(await params).token} />;
}
