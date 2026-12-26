/** The most an event may suggest per person. The database holds the same limit. */
export const MAX_SUGGESTED_PRICE = 100_000;

export type SuggestedPrice = { ok: true; value: number | null } | { ok: false; error: string };

/** Reads a typed price: blank means no price, 0 means free. */
export function parseSuggestedPrice(input: unknown): SuggestedPrice {
  if (input === null || input === undefined) return { ok: true, value: null };
  const text = String(input).trim();
  if (text === "") return { ok: true, value: null };
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount < 0) {
    return { ok: false, error: "Enter the price per person as a number, such as 25." };
  }
  if (amount > MAX_SUGGESTED_PRICE) {
    return { ok: false, error: "That price per person is too high." };
  }
  return { ok: true, value: Math.round(amount * 100) / 100 };
}

/** "Free", "$25 per person" or "$24.50 per person". */
export function suggestedPriceText(amount: number): string {
  if (amount <= 0) return "Free";
  const cents = Number.isInteger(amount) ? 0 : 2;
  const dollars = amount.toLocaleString("en-US", { minimumFractionDigits: cents, maximumFractionDigits: cents });
  return "$" + dollars + " per person";
}
