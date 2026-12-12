import { redirect } from "next/navigation";

/** Positions live on a Settings tab; this path is a shortcut to it. */
export default function PositionsShortcut() {
  redirect("/settings?tab=positions");
}
