import { Phone } from "lucide-react";

const call = "inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full border border-border px-4 text-sm font-semibold text-foreground no-underline";

/** Someone to call, on every ride screen. */
export function RideHelp({ officerPhone, driver }: { officerPhone: string | null; driver?: { name: string; phone: string | null } | null }) {
  return (
    <div className="flex flex-wrap gap-2">
      {driver?.phone && <a className={call} href={`tel:${driver.phone}`}><Phone size={16} aria-hidden /> Call {driver.name}</a>}
      {officerPhone && <a className={call} href={`tel:${officerPhone}`}>Call the officer</a>}
      <a className={call} href="tel:911">911</a>
    </div>
  );
}
