import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { Landing } from "@/components/marketing/landing";

export const metadata: Metadata = {
  title: "TouseOS: run your chapter in one place",
  description: "Dues, roster, events and messages for fraternities and sororities, in one place.",
};

/** Signed-in people go to their chapter; everyone else sees the landing page. */
export default async function RootPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect("/home");
  return <Landing />;
}
