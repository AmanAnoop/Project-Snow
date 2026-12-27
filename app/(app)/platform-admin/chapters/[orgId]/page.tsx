import { notFound } from "next/navigation";
import { ChapterFeatures } from "@/components/platform-admin/chapter-features";
import { isPlatformAdminUser } from "@/lib/platform-admin";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Chapter features" };
export const dynamic = "force-dynamic";

/** Confirmed platform staff only. For anyone else there is no such page. The route behind it checks again. */
export default async function ChapterFeaturesPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!isPlatformAdminUser(user)) notFound();
  return <ChapterFeatures orgId={(await params).orgId} />;
}
