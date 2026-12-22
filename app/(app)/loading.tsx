import { PageSkeleton } from "@/components/ui";

/** Any signed-in page without its own loading screen. */
export default function AppLoading() {
  return <PageSkeleton stats={0} rows={4} />;
}
