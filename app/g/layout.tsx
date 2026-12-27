import type { Metadata } from "next";

/** What a chat's preview shows: no event, no place, no name. The address is never sent on to other sites. */
export const metadata: Metadata = {
  title: "Your guest pass",
  description: "Open this to get in.",
  robots: { index: false, follow: false, noarchive: true },
  referrer: "no-referrer",
};

export default function PassLayout({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col bg-bg px-4 py-6 text-foreground">{children}</main>;
}
