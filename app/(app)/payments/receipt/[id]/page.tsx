import Link from "next/link";
import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Badge, Card, PageHeader } from "@/components/ui";
import { PrintButton } from "@/components/payments/print-button";
import { uuid } from "@/lib/api/org-route";
import { methodName, receiptStatus } from "@/lib/payments/receipt-words";
import { createClient } from "@/lib/supabase/server";
import { formatCurrency, formatDate } from "@/lib/utils";

/** One receipt. The database shows it only to finance officers and the member it belongs to. */
export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const supabase = (await createClient()) as SupabaseClient;
  const { data: r, error } = await supabase.from("payment_receipts")
    .select("receipt_number, kind, status, method, mode, amount_cents, late_fee_cents, payer_name, charge_title, created_at, organizations(name)")
    .eq("id", id).maybeSingle();
  if (error) throw error;
  if (!r) notFound();

  const org = (Array.isArray(r.organizations) ? r.organizations[0] : r.organizations) as { name?: string } | null;
  const status = receiptStatus(r.kind, r.status);
  const refund = r.kind === "refund";
  const lines: Array<[string, string]> = [
    [refund ? "Refunded by" : "Paid to", org?.name ?? "Your chapter"],
    [refund ? "Refunded to" : "For", r.payer_name ?? "Former member"],
    ["Charge", r.charge_title ?? "Chapter payment"],
    ["Date", formatDate(r.created_at)],
    ["How", methodName(r.method)],
    ...(Number(r.late_fee_cents) > 0 ? [["Late fee included", formatCurrency(Number(r.late_fee_cents) / 100)] as [string, string]] : []),
  ];

  return (
    <div className="ds-page-stack mx-auto w-full max-w-lg">
      <PageHeader
        title={`${refund ? "Refund" : "Receipt"} no. ${r.receipt_number}`}
        description={r.mode === "test" ? "Made in test mode. No real money moved." : undefined}
        action={<PrintButton />}
      />
      <Card>
        <div className="flex items-center justify-between gap-3">
          <p className="m-0 text-[26px] font-semibold tabular-nums text-foreground">{formatCurrency(Number(r.amount_cents) / 100)}</p>
          <Badge label={status.label} color={status.color} />
        </div>
        <dl className="m-0 mt-4">
          {lines.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4 border-t border-border py-2.5 text-sm">
              <dt className="text-muted">{label}</dt>
              <dd className="m-0 text-right text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Link href="/payments" className="text-[13px] text-muted print:hidden">Back to Dues</Link>
    </div>
  );
}
