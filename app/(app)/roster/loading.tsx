import { PageSkeleton } from "@/components/ui";

export default function RosterLoading() {
  return <PageSkeleton stats={0} rows={5} />;
}
