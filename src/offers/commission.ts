// The sale's revenue split (artist share, pool, card fee…) lives in
// src/revenue/; this file only keeps the bid floor.

// Lowest offer the artist's maxDiscountPercent allows:
// priceAmount × (100 − pct) / 100, rounded UP so a buyer can never get even
// one minor unit below the artist's floor.
export function minimumOfferAmount(
  priceAmount: bigint,
  maxDiscountPercent: number,
): bigint {
  const numerator = priceAmount * BigInt(100 - maxDiscountPercent);
  return (numerator + 99n) / 100n;
}
