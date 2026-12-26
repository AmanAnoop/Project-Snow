"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui";

export function PrintButton() {
  return <Button variant="secondary" size="sm" className="print:hidden" icon={<Printer size={14} />} onClick={() => window.print()}>Print</Button>;
}
