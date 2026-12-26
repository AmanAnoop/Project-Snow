import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import Script from "next/script";
import { Toaster } from "react-hot-toast";
import { AppProviders } from "@/components/providers/app-providers";
import { THEME_INIT_SCRIPT } from "@/lib/touse-theme";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });

export const metadata: Metadata = {
  title: { default: "TouseOS", template: "%s | TouseOS" },
  description:
    "The campus organization operating system for fraternities, sororities, and club sports.",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icons/icon-192.png", type: "image/png", sizes: "192x192" },
    ],
    apple: "/icons/apple-touch-icon.png",
  },
  appleWebApp: { capable: true, title: "TouseOS", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: "#0C0C10",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning data-theme="dark" className={geist.variable}>
      <head>
        <Script id="touse-theme-init" strategy="beforeInteractive">
          {THEME_INIT_SCRIPT}
        </Script>
      </head>
      <body>
        <AppProviders>
          {children}
        </AppProviders>
        <Toaster
          position="bottom-right"
          containerClassName="app-toasts"
          toastOptions={{
            duration: 4000,
            style: {
              width: "320px",
              background: "var(--color-bg-raised)",
              color: "var(--color-text-primary)",
              border: "1px solid var(--color-border)",
              boxShadow: "var(--shadow-md)",
              fontSize: "13px",
            },
          }}
        />
      </body>
    </html>
  );
}
