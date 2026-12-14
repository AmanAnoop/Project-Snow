import type { Metadata } from "next";
import { Bricolage_Grotesque, Hanken_Grotesk, Inter, JetBrains_Mono } from "next/font/google";
import { LabSwitcher } from "@/components/design-lab/lab-switcher";
import "./lab.css";

// Hidden comparison page for choosing a visual direction. Not linked from
// the app, not indexed, and it reads no real data.
export const metadata: Metadata = {
  title: "Design lab",
  robots: { index: false, follow: false },
};

const display = Bricolage_Grotesque({ subsets: ["latin"], variable: "--lab-font-a", display: "swap" });
const inter = Inter({ subsets: ["latin"], variable: "--lab-font-b", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--lab-font-mono", display: "swap" });
const grotesk = Hanken_Grotesk({ subsets: ["latin"], variable: "--lab-font-c", display: "swap" });

export default function DesignLabPage() {
  return (
    <div className={`lab ${display.variable} ${inter.variable} ${mono.variable} ${grotesk.variable}`}>
      <LabSwitcher />
    </div>
  );
}
