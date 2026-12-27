import { PageSkeleton } from "@/components/ui";

export default function TasksLoading() {
  return <PageSkeleton stats={0} rows={5} />;
}
