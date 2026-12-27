import { escapeHtml } from "@/lib/invite-links";
import { formatInZone } from "@/lib/datetime";

/**
 * The thank-you and receipt for one gift. A draft: nothing sends it yet. It
 * makes no claim about tax, which depends on who receives the money.
 */
export function donationReceipt(gift: {
  id: string;
  chapter: string;
  campaign: string;
  beneficiary?: string | null;
  donorName?: string | null;
  anonymous?: boolean;
  amount: number;
  givenAt: string;
  timeZone: string;
}) {
  const name = gift.donorName?.trim();
  // A receipt shows the cents.
  const amount = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(gift.amount);
  const lines = [
    name && name !== "Guest" && name !== "Anonymous" ? `Dear ${name},` : "Hello,",
    `Thank you for your gift of ${amount} to ${gift.campaign}, run by ${gift.chapter}${gift.beneficiary ? ` for ${gift.beneficiary}` : ""}.`,
    `Date: ${formatInZone(gift.givenAt, "date", gift.timeZone)}\nAmount: ${amount}\nReceipt ${gift.id.slice(0, 8).toUpperCase()}`,
    "Keep this for your records. To ask whether your gift is tax-deductible, contact the chapter.",
    gift.chapter,
  ];
  return {
    subject: `Thank you for your gift to ${gift.campaign}`,
    text: lines.join("\n\n"),
    html: lines.map((l) => `<p>${escapeHtml(l).replace(/\n/g, "<br>")}</p>`).join(""),
  };
}
