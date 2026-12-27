import { GuestPass } from "@/components/party/guest-pass";

export const dynamic = "force-dynamic";

/** Public. What it shows comes from a route that limits how often a phone may ask. */
export default async function GuestPassPage({ params }: { params: Promise<{ token: string }> }) {
  return <GuestPass token={(await params).token} />;
}
