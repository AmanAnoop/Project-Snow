import { DriverScreen } from "@/components/rides/driver-screen";

export const metadata = { title: "Drive tonight" };

export default async function DrivePage({ params }: { params: Promise<{ eventId: string }> }) {
  return <div className="mx-auto max-w-md"><DriverScreen path={`events/${(await params).eventId}/drive`} ask={{}} signUp={{ name: "", phone: "" }} /></div>;
}
