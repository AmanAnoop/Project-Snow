/** The most an event may suggest per person. The database holds the same limit. */
export const MAX_SUGGESTED_PRICE = 100_000;

export type SuggestedPrice = { ok: true; value: number | null } | { ok: false; error: string };

/** Reads a typed price: blank means no price, 0 means free. */
export function parseSuggestedPrice(input: unknown): SuggestedPrice {
  if (input === null || input === undefined) return { ok: true, value: null };
  const invalid = { ok: false, error: "Enter the price per person as a decimal, such as 25 or 24.50." } as const;
  if (typeof input !== "number" && typeof input !== "string") return invalid;
  if (typeof input === "number") {
    if (!Number.isFinite(input) || input < 0) return invalid;
    // Small numbers can stringify with an exponent. They already round to zero.
    if (input < 0.005) return { ok: true, value: 0 };
  }
  const text = String(input).trim();
  if (text === "") return { ok: true, value: null };
  if (typeof input === "number" && input > MAX_SUGGESTED_PRICE) {
    return { ok: false, error: "That price per person is too high." };
  }
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return invalid;

  const [whole, fraction = ""] = text.split(".");
  const dollars = Number(whole);
  if (dollars > MAX_SUGGESTED_PRICE || (dollars === MAX_SUGGESTED_PRICE && /[1-9]/.test(fraction))) {
    return { ok: false, error: "That price per person is too high." };
  }
  // Read the cents and rounding digit separately so a price like 1.005 rounds up.
  const cents = Number(fraction.slice(0, 2).padEnd(2, "0"));
  const roundUp = (fraction[2] ?? "0") >= "5" ? 1 : 0;
  return { ok: true, value: (dollars * 100 + cents + roundUp) / 100 };
}

/** "Free", "$25 per person" or "$24.50 per person". */
export function suggestedPriceText(amount: number): string {
  if (amount <= 0) return "Free";
  const cents = Number.isInteger(amount) ? 0 : 2;
  const dollars = amount.toLocaleString("en-US", { minimumFractionDigits: cents, maximumFractionDigits: cents });
  return "$" + dollars + " per person";
}
