/**
 * What the buyer of a purchase is charged: the price plus their share of the
 * card fee (0 / null for bank transfers, bids and older orders). Payment
 * checks and refunds use this, never `amount` alone.
 */
export function chargedAmount(order: {
  amount: bigint;
  buyerFeeAmount: bigint | null;
}): bigint {
  return order.amount + (order.buyerFeeAmount ?? 0n);
}
