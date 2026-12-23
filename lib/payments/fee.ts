/**
 * TouseOS's share of a card payment, in percent. The only place it is set:
 * every checkout and every screen that mentions it reads this.
 */
export const PLATFORM_FEE_PERCENT = 0.25;

export function platformFeeCents(totalCents: number): number {
  return Math.max(0, Math.round((totalCents * PLATFORM_FEE_PERCENT) / 100));
}
