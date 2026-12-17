import { addBusinessDays } from '../common/business-days';
import { minorToDecimal } from '../payments/money';

/** 1500050n TRY → "15.000,50 ₺" — for emails (plain text, Turkish). */
export function formatMoney(minor: bigint, currency: string): string {
  return new Intl.NumberFormat('tr-TR', { style: 'currency', currency }).format(
    Number(minorToDecimal(minor)),
  );
}

/**
 * When the seller must have handed a paid order to the carrier: the
 * shippingDays promised at purchase, in business days from the confirmed
 * payment. Null before the payment is confirmed, or on an order without the
 * promise (bids).
 */
export function shipByDeadline(
  heldAt: Date | null | undefined,
  shippingDays: number | null | undefined,
): Date | null {
  if (!heldAt || shippingDays == null) return null;
  return addBusinessDays(heldAt, shippingDays);
}
