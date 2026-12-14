import type { Metadata } from "next";
import { Bricolage_Grotesque, Geist, Geist_Mono, Hanken_Grotesk, Instrument_Sans, Instrument_Serif } from "next/font/google";
import { DirectionsV2 } from "@/components/design-lab/directions-v2";
import "../lab.css";
import "./v2.css";

// Hidden comparison page for the member-first rework: three directions, each
// with its own font pairing. Not linked from the app, not indexed, no real data.
export const metadata: Metadata = {
  title: "Design lab: directions and fonts",
  robots: { index: false, follow: false },
};

const geist = Geist({ subsets: ["latin"], variable: "--f-geist", display: "swap" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--f-geist-mono", display: "swap" });
const bricolage = Bricolage_Grotesque({ subsets: ["latin"], variable: "--f-bricolage", display: "swap" });
const hanken = Hanken_Grotesk({ subsets: ["latin"], variable: "--f-hanken", display: "swap" });
const instrumentSans = Instrument_Sans({ subsets: ["latin"], variable: "--f-instrument-sans", display: "swap" });
const instrument = Instrument_Serif({ subsets: ["latin"], weight: "400", style: ["normal", "italic"], variable: "--f-instrument", display: "swap" });

export default function DesignLabV2Page() {
  return (
    <div className={`lab lab2 ${geist.variable} ${geistMono.variable} ${bricolage.variable} ${hanken.variable} ${instrument.variable} ${instrumentSans.variable}`}>
      <DirectionsV2 />
    </div>
  );
}
