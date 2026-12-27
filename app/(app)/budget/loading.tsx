import { PageSkeleton } from "@/components/ui";

export default function BudgetLoading() {
  return <PageSkeleton stats={0} rows={5} />;
}
