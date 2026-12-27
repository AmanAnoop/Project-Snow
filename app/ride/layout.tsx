import type { Metadata } from "next";

/** What a group chat's preview shows: no event, no place, no name. The address is never sent on to other sites. */
export const metadata: Metadata = {
  title: "Get a ride home",
  description: "A free ride home with a sober driver.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function RideLayout({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto min-h-dvh w-full max-w-md bg-bg px-4 py-6 text-foreground">{children}</main>;
}
