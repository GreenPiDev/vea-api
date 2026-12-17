import {
  hppWebhookSignature,
  signatureMatches,
  type HppWebhookFields,
} from './iyzico-signing';
import type { WebhookNotice } from '../payment.types';

export const IYZICO_WEBHOOK_SIGNATURE_HEADER = 'x-iyz-signature-v3';

// A checkout-form payment's notification. Other event types (subscriptions,
// contactless, …) aren't products vea uses.
const CHECKOUT_EVENT = 'CHECKOUT_FORM_AUTH';

/**
 * Reads an iyzico merchant notification (HPP format). Only says *which*
 * checkout to look at again — the body's status is never acted on; the
 * caller asks iyzico for the payment by token, as for the browser callback.
 *
 * A notification without a signature is accepted only while
 * `requireSignature` is off (iyzico sends `X-IYZ-SIGNATURE-V3` only once it
 * has enabled the feature on the account); a signature that is present must
 * always match.
 */
export function readIyzicoWebhook(
  body: unknown,
  signature: string | undefined,
  secretKey: string,
  requireSignature: boolean,
): WebhookNotice {
  const fields = hppFields(body);
  if (!fields) return { kind: 'rejected', reason: 'malformed body' };

  if (signature) {
    const expected = hppWebhookSignature(fields, secretKey);
    if (!signatureMatches(expected, signature.toLowerCase())) {
      return { kind: 'rejected', reason: 'bad signature' };
    }
  } else if (requireSignature) {
    return { kind: 'rejected', reason: 'missing signature' };
  }

  if (fields.iyziEventType !== CHECKOUT_EVENT) {
    return { kind: 'ignored', reason: `event ${fields.iyziEventType}` };
  }
  return {
    kind: 'checkout',
    token: fields.token,
    reference: fields.paymentConversationId,
    signed: Boolean(signature),
  };
}

function hppFields(body: unknown): HppWebhookFields | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  const text = (value: unknown, max: number): string | null =>
    typeof value === 'string' && value.length > 0 && value.length <= max
      ? value
      : typeof value === 'number' && Number.isSafeInteger(value)
        ? String(value)
        : null;
  const fields = {
    iyziEventType: text(b.iyziEventType, 64),
    // A long in iyzico's JSON; signed as its decimal digits.
    iyziPaymentId: text(b.iyziPaymentId, 32),
    token: text(b.token, 200),
    paymentConversationId: text(b.paymentConversationId, 200),
    status: text(b.status, 64),
  };
  if (Object.values(fields).some((v) => v === null)) return null;
  return fields as HppWebhookFields;
}
