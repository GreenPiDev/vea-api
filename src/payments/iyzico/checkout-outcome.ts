import { decimalToMinor } from '../money';
import { price, responseSignature, signatureMatches } from './iyzico-signing';
import type { CheckoutFormDetailResponse } from './iyzico.types';
import type { CheckoutExpectation, CheckoutOutcome } from '../payment.types';

/**
 * Turns iyzico's checkout-form detail (retrieved server-side by token —
 * never trust what the browser posts to the callback) into a decision.
 *
 * Order matters:
 *  1. A failure response or a non-SUCCESS payment → `not_paid`.
 *  2. The response signature must verify — otherwise `untrusted` (the caller
 *     changes nothing and tries again later).
 *  3. Basket id, currency and both amounts must equal what vea asked for —
 *     a paid but different payment is `mismatch` (refund it, never sell).
 *  4. fraudStatus: 1 → `paid`; 0 → `review` (iyzico still checking — don't
 *     sell, don't release the reservation); -1 → `not_paid`.
 */
export function interpretCheckoutDetail(
  detail: CheckoutFormDetailResponse,
  expected: CheckoutExpectation,
  secretKey: string,
): CheckoutOutcome {
  if (detail.status !== 'success' || detail.paymentStatus !== 'SUCCESS') {
    return {
      kind: 'not_paid',
      reason:
        detail.errorMessage ??
        `paymentStatus ${detail.paymentStatus ?? 'missing'}`,
    };
  }

  const signed = [
    detail.paymentStatus,
    detail.paymentId,
    detail.currency,
    detail.basketId,
    detail.conversationId,
    detail.paidPrice,
    detail.price,
    detail.token,
  ];
  if (signed.some((value) => value === undefined || value === null)) {
    return { kind: 'untrusted', reason: 'signed fields missing' };
  }
  const values = signed.map(String);
  values[5] = price(values[5]);
  values[6] = price(values[6]);
  if (
    !signatureMatches(responseSignature(values, secretKey), detail.signature)
  ) {
    return { kind: 'untrusted', reason: 'signature mismatch' };
  }

  const paymentId = detail.paymentId!;
  const item = detail.itemTransactions?.find(
    (t) => t.itemId === expected.itemId,
  );
  const mismatch = (reason: string): CheckoutOutcome => ({
    kind: 'mismatch',
    paymentId,
    reason,
  });
  if (detail.basketId !== expected.reference) {
    return mismatch(`basketId ${detail.basketId}`);
  }
  if (detail.currency !== expected.currency) {
    return mismatch(`currency ${detail.currency}`);
  }
  let paid: bigint;
  let listed: bigint;
  try {
    paid = decimalToMinor(detail.paidPrice!);
    listed = decimalToMinor(detail.price!);
  } catch {
    return mismatch('unreadable amount');
  }
  if (paid !== expected.amount || listed !== expected.amount) {
    return mismatch(`amount ${detail.paidPrice}/${detail.price}`);
  }
  if (!item?.paymentTransactionId) {
    return mismatch('item transaction missing');
  }

  if (detail.fraudStatus === 1) {
    return {
      kind: 'paid',
      paymentId,
      itemRef: String(item.paymentTransactionId),
    };
  }
  if (detail.fraudStatus === 0) return { kind: 'review', paymentId };
  return { kind: 'not_paid', reason: `fraudStatus ${detail.fraudStatus}` };
}
