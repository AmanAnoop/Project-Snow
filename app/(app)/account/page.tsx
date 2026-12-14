import { redirect } from "next/navigation";

/** Account settings live on the profile page now; keep old links working. */
const TAB_MAP: Record<string, string> = {
  profile: "profile",
  security: "security",
  notifications: "notifications",
  orgs: "orgs",
};

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  const target = tab && TAB_MAP[tab] ? TAB_MAP[tab] : "security";
  redirect(`/profile?tab=${target}`);
}
