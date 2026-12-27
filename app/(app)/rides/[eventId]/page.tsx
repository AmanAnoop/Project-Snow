import { RideBoard } from "@/components/rides/ride-board";

export const metadata = { title: "Safe rides" };

export default async function RideNightPage({ params }: { params: Promise<{ eventId: string }> }) {
  return <RideBoard eventId={(await params).eventId} />;
}
