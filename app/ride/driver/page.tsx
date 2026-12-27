import type { Metadata } from "next";
import { OutsideDriver } from "@/components/rides/outside-driver";

export const metadata: Metadata = { title: "Drive tonight", description: "Give people a sober ride home." };

export default function OutsideDriverPage() {
  return <OutsideDriver />;
}
